package main

import (
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"strings"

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

type app struct {
	songs  []song.Song
	bySlug map[string]song.Song
	static http.Handler
}

func newApp(songs []song.Song) (*app, error) {
	staticFS, err := fs.Sub(staticFiles, "static")
	if err != nil {
		return nil, err
	}
	bySlug := make(map[string]song.Song, len(songs))
	for _, item := range songs {
		bySlug[item.Slug] = item
	}
	return &app{songs: songs, bySlug: bySlug, static: http.StripPrefix("/static/", http.FileServer(http.FS(staticFS)))}, nil
}

func (a *app) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if strings.HasPrefix(r.URL.Path, "/static/") {
		a.static.ServeHTTP(w, r)
		return
	}
	if r.URL.Path == "/healthz" {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusOK)
		_, _ = fmt.Fprintln(w, "ok")
		return
	}
	w.Header().Set("Vary", "HX-Request, HX-History-Restore-Request, HX-Request-Type")

	var page templ.Component
	title := "Songs"
	if r.URL.Path == "/" {
		selectedTags := r.URL.Query()["tag"]
		page = templates.SongList(song.FilterByTags(a.songs, selectedTags), song.AllTags(a.songs), selectedTags)
	} else {
		slug := strings.TrimPrefix(r.URL.Path, "/")
		if slug == "" || strings.Contains(slug, "/") || strings.Contains(slug, ".") {
			http.NotFound(w, r)
			return
		}
		item, ok := a.bySlug[slug]
		if !ok {
			http.NotFound(w, r)
			return
		}
		title = item.Title
		selectedKey := r.URL.Query().Get("key")
		if selectedKey != "" {
			if _, err := item.Transpose(selectedKey); err != nil {
				http.Error(w, "invalid key", http.StatusBadRequest)
				return
			}
		}
		keyOptions := item.KeyOptions(selectedKey)
		variants := make([]templates.LyricsVariant, 0, len(keyOptions))
		if len(keyOptions) == 0 {
			variants = append(variants, templates.LyricsVariant{Song: item, Selected: true})
		} else {
			for _, option := range keyOptions {
				transposed, err := item.Transpose(option.Value)
				if err != nil {
					http.Error(w, "render page", http.StatusInternalServerError)
					return
				}
				variants = append(variants, templates.LyricsVariant{
					Key:      option.Value,
					Song:     transposed,
					Selected: option.Selected,
				})
			}
		}
		page = templates.SongPage(item, keyOptions, r.URL.Query().Get("chords") == "on", variants)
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
	log.Printf("listening on http://%s", addr)
	return http.ListenAndServe(addr, application)
}
