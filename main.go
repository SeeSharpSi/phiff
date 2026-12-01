package main

import (
	"context"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/a-h/templ"
	"worship-site/internal/song"
	"worship-site/templates"
)

//go:embed static
var staticFiles embed.FS

//go:embed songs/*.json
var songFiles embed.FS

var staticVersion = func() string {
	hash := sha256.New()
	err := fs.WalkDir(staticFiles, "static", func(path string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		data, err := staticFiles.ReadFile(path)
		if err != nil {
			return err
		}
		_, _ = hash.Write([]byte(path))
		_, _ = hash.Write(data)
		return nil
	})
	if err != nil {
		panic(err)
	}
	return hex.EncodeToString(hash.Sum(nil))[:12]
}()

type songView struct {
	item        song.Song
	options     []song.KeyOption
	variants    map[string]song.Song
	originalKey string
}

type app struct {
	songs    []song.Song
	bySlug   map[string]songView
	allTags  []string
	staticFS fs.FS
	static   http.Handler
}

func newApp(songs []song.Song) (*app, error) {
	staticFS, err := fs.Sub(staticFiles, "static")
	if err != nil {
		return nil, err
	}
	bySlug := make(map[string]songView, len(songs))
	for _, item := range songs {
		view := songView{item: item, variants: make(map[string]song.Song)}
		options := item.KeyOptions("")
		if len(options) > 0 {
			view.options = options
			for _, option := range options {
				transposed, err := item.Transpose(option.Value)
				if err != nil {
					return nil, fmt.Errorf("song %q: build key variants: %w", item.Slug, err)
				}
				view.variants[option.Value] = transposed
				if option.Selected {
					view.originalKey = option.Value
				}
			}
		}
		bySlug[item.Slug] = view
	}
	return &app{
		songs:    songs,
		bySlug:   bySlug,
		allTags:  song.AllTags(songs),
		staticFS: staticFS,
		static:   http.StripPrefix("/static/", http.FileServer(http.FS(staticFS))),
	}, nil
}

// resolveCapo reads the requested capo fret. An absent parameter keeps the
// song's stored default; an explicit 0 means no capo.
func resolveCapo(query url.Values, fallback int) (int, error) {
	values, present := query["capo"]
	if !present {
		return fallback, nil
	}
	raw := ""
	if len(values) > 0 {
		raw = values[0]
	}
	capo, err := strconv.Atoi(raw)
	if err != nil || capo < 0 || capo > song.MaxCapo {
		return 0, errors.New("invalid capo")
	}
	return capo, nil
}

// capoShapeKey maps a sounding key to the written chord-shape key by shifting
// its pitch down by the capo fret.
func capoShapeKey(options []song.KeyOption, sounding string, capo int) (string, bool) {
	for _, option := range options {
		if option.Value != sounding {
			continue
		}
		shapePitch := ((option.Pitch-capo)%12 + 12) % 12
		for _, shape := range options {
			if shape.Pitch == shapePitch {
				return shape.Value, true
			}
		}
	}
	return "", false
}

func (a *app) serveStatic(w http.ResponseWriter, r *http.Request) {
	rel := strings.TrimPrefix(r.URL.Path, "/static/")
	name := path.Clean(rel)
	if rel == "" || name == "." || !fs.ValidPath(name) {
		w.Header().Set("Cache-Control", "no-store")
		http.NotFound(w, r)
		return
	}
	info, err := fs.Stat(a.staticFS, name)
	if err != nil || info.IsDir() {
		w.Header().Set("Cache-Control", "no-store")
		http.NotFound(w, r)
		return
	}
	query, err := url.ParseQuery(r.URL.RawQuery)
	versions := query["v"]
	if err == nil && len(query) == 1 && len(versions) == 1 && versions[0] == staticVersion {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else {
		w.Header().Set("Cache-Control", "no-store")
	}
	a.static.ServeHTTP(w, r)
}

func (a *app) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		w.Header().Set("Cache-Control", "no-store")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if strings.HasPrefix(r.URL.Path, "/static/") {
		a.serveStatic(w, r)
		return
	}
	if r.URL.Path == "/healthz" {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusOK)
		_, _ = fmt.Fprintln(w, "ok")
		return
	}
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Vary", "HX-Request, HX-History-Restore-Request, HX-Request-Type")

	query := r.URL.Query()
	selectedTags := song.NormalizeTags(query["tag"])
	allTags := a.allTags
	var page templ.Component
	title := "Songs"
	if r.URL.Path == "/" {
		page = templates.SongList(song.FilterByTags(a.songs, selectedTags), allTags, selectedTags)
	} else {
		slug := strings.TrimPrefix(r.URL.Path, "/")
		if slug == "" || strings.Contains(slug, "/") || strings.Contains(slug, ".") {
			http.NotFound(w, r)
			return
		}
		view, ok := a.bySlug[slug]
		if !ok {
			http.NotFound(w, r)
			return
		}
		item := view.item
		title = item.Title
		selectedCapo, err := resolveCapo(query, item.Capo)
		if err != nil {
			http.Error(w, "invalid capo", http.StatusBadRequest)
			return
		}
		selectedKey := query.Get("key")
		capoOn := query.Get("capoOn") == "on"
		keyOptions := []song.KeyOption(nil)
		variants := make([]templates.LyricsVariant, 0, len(view.options))
		if len(view.options) > 0 {
			if selectedKey == "" {
				selectedKey = view.originalKey
			}
			if _, ok := view.variants[selectedKey]; !ok {
				http.Error(w, "invalid key", http.StatusBadRequest)
				return
			}
			shapeKey := selectedKey
			if capoOn {
				var ok bool
				shapeKey, ok = capoShapeKey(view.options, selectedKey, selectedCapo)
				if !ok {
					http.Error(w, "invalid key", http.StatusBadRequest)
					return
				}
			}
			keyOptions = make([]song.KeyOption, len(view.options))
			copy(keyOptions, view.options)
			for index := range keyOptions {
				keyOptions[index].Selected = keyOptions[index].Value == selectedKey
				variants = append(variants, templates.LyricsVariant{
					Key:      keyOptions[index].Value,
					Pitch:    keyOptions[index].Pitch,
					Song:     view.variants[keyOptions[index].Value],
					Selected: keyOptions[index].Value == shapeKey,
				})
			}
		} else {
			variants = append(variants, templates.LyricsVariant{Song: item, Selected: true})
		}
		page = templates.SongPage(item, keyOptions, selectedCapo, capoOn, query.Get("chords") == "on", variants, templates.KnownTags(allTags, selectedTags))
	}

	fragment := r.Header.Get("HX-Request") == "true" &&
		r.Header.Get("HX-History-Restore-Request") != "true" &&
		r.Header.Get("HX-Request-Type") == "partial"
	component := templates.FullPage(title, page, staticVersion)
	if fragment {
		component = templates.PageFragment(title, page)
	}
	var output strings.Builder
	if err := component.Render(r.Context(), &output); err != nil {
		log.Printf("render %s: %v", r.URL.Path, err)
		http.Error(w, "render page", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = fmt.Fprint(w, output.String())
}

func main() {
	addr := flag.String("addr", "localhost:8080", "HTTP listen address")
	flag.Parse()
	if err := run(*addr); err != nil {
		log.Fatal(err)
	}
}

func run(addr string) error {
	songs, err := song.LoadFS(songFiles, "songs")
	if err != nil {
		return err
	}
	application, err := newApp(songs)
	if err != nil {
		return err
	}
	listener, err := net.Listen("tcp", addr)
	if err != nil {
		return err
	}
	defer listener.Close()
	server := &http.Server{
		Handler:           application,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	errCh := make(chan error, 1)
	go func() {
		log.Printf("listening on http://%s", listener.Addr())
		errCh <- server.Serve(listener)
	}()

	select {
	case err := <-errCh:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	case <-ctx.Done():
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := server.Shutdown(shutdownCtx); err != nil {
			_ = server.Close()
			return err
		}
		if err := <-errCh; err != nil && !errors.Is(err, http.ErrServerClosed) {
			return err
		}
		return nil
	}
}
