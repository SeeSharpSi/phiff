package main

import (
	"bytes"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"reflect"
	"regexp"
	"runtime"
	"strings"
	"syscall"
	"testing"
	"time"

	"worship-site/internal/song"
)

const fixtureSongsDir = "tests/fixtures/songs"

func testApp(t *testing.T) *app {
	t.Helper()
	songs, err := song.LoadDir(fixtureSongsDir)
	if err != nil {
		t.Fatal(err)
	}
	application, err := newApp(songs)
	if err != nil {
		t.Fatal(err)
	}
	return application
}

func TestPagesAndNavigationResponses(t *testing.T) {
	handler := testApp(t)
	tests := []struct {
		name, path, hxRequest, history, requestType, want, unwanted string
	}{
		{"index full", "/", "", "", "", "<!doctype html>", ""},
		{"song full", "/amazing-grace", "", "", "", "<!doctype html>", ""},
		{"htmx partial", "/amazing-grace", "true", "", "partial", "<main id=\"content\"", "<!doctype html>"},
		{"history restore full", "/amazing-grace", "true", "true", "partial", "<!doctype html>", ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, tt.path, nil)
			if tt.hxRequest != "" {
				req.Header.Set("HX-Request", tt.hxRequest)
			}
			if tt.history != "" {
				req.Header.Set("HX-History-Restore-Request", tt.history)
			}
			if tt.requestType != "" {
				req.Header.Set("HX-Request-Type", tt.requestType)
			}
			res := httptest.NewRecorder()
			handler.ServeHTTP(res, req)
			if res.Code != http.StatusOK || !strings.Contains(res.Body.String(), tt.want) {
				t.Fatalf("status/body mismatch: %d %q", res.Code, res.Body.String())
			}
			if tt.unwanted != "" && strings.Contains(res.Body.String(), tt.unwanted) {
				t.Fatalf("response unexpectedly contains %q", tt.unwanted)
			}
			if !strings.Contains(res.Header().Get("Vary"), "HX-History-Restore-Request") {
				t.Fatalf("Vary = %q", res.Header().Get("Vary"))
			}
		})
	}
}

func TestChordRenderingFullAndHTMX(t *testing.T) {
	handler := testApp(t)
	for _, hxRequest := range []string{"", "true"} {
		req := httptest.NewRequest(http.MethodGet, "/amazing-grace", nil)
		if hxRequest != "" {
			req.Header.Set("HX-Request", hxRequest)
			req.Header.Set("HX-Request-Type", "partial")
		}
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, req)
		body := res.Body.String()
		wantChordWord := `<span class="lyric-chord">G</span><span class="lyric-text">Amazing</span>`
		if res.Code != http.StatusOK || !strings.Contains(body, wantChordWord) {
			t.Fatalf("HX-Request=%q: missing chord association: %s", hxRequest, body)
		}
		if hxRequest == "true" && strings.Contains(body, "<!doctype html>") {
			t.Fatalf("HTMX response unexpectedly contains full-page doctype: %s", body)
		}
		if !strings.Contains(body, "That saved a wretch like me!") {
			t.Fatalf("HX-Request=%q: unannotated lyric row changed: %s", hxRequest, body)
		}
		if strings.Contains(body, `lyric-chord"></span>`) || strings.Contains(body, "undefined") {
			t.Fatalf("HX-Request=%q: placeholder chord markup: %s", hxRequest, body)
		}
	}
}

func TestTagFilter(t *testing.T) {
	handler := testApp(t)
	tests := []struct {
		name, path string
		contains   []string
		missing    []string
	}{
		{
			name:     "all songs",
			path:     "/",
			contains: []string{"Amazing Grace", "Chord Test", `<summary>Tags</summary>`, `value="grace"`},
		},
		{
			name:     "one tag",
			path:     "/?tag=grace",
			contains: []string{"Amazing Grace", `<input type="checkbox" name="tag" value="grace" checked>`},
			missing:  []string{"Chord Test"},
		},
		{
			name:     "any selected tag",
			path:     "/?tag=grace&tag=test",
			contains: []string{"Amazing Grace", "Chord Test"},
		},
		{
			name:     "no matches",
			path:     "/?tag=missing",
			contains: []string{"No songs match those tags."},
			missing:  []string{"Amazing Grace", "Chord Test"},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			res := httptest.NewRecorder()
			handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, tt.path, nil))
			body := res.Body.String()
			if res.Code != http.StatusOK {
				t.Fatalf("GET %s = %d", tt.path, res.Code)
			}
			for _, want := range tt.contains {
				if !strings.Contains(body, want) {
					t.Errorf("missing %q", want)
				}
			}
			for _, unwanted := range tt.missing {
				if strings.Contains(body, unwanted) {
					t.Errorf("unexpected %q", unwanted)
				}
			}
		})
	}
}

func TestTagFilterHiddenWithoutTags(t *testing.T) {
	item := song.Song{
		Slug:  "plain-song",
		Title: "Plain song",
		Parts: map[string]song.Part{"verse": {Label: "Verse", Lines: []string{"A lyric"}}},
		Order: []string{"verse"},
	}
	handler, err := newApp([]song.Song{item})
	if err != nil {
		t.Fatal(err)
	}
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/", nil))
	if res.Code != http.StatusOK || strings.Contains(res.Body.String(), "tag-filter") {
		t.Fatalf("untagged catalog rendered tag filter: %d %q", res.Code, res.Body.String())
	}
}

func TestHealthCheck(t *testing.T) {
	handler := testApp(t)
	for _, method := range []string{http.MethodGet, http.MethodHead} {
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, httptest.NewRequest(method, "/healthz", nil))
		if res.Code != http.StatusOK {
			t.Fatalf("%s /healthz = %d, want 200", method, res.Code)
		}
		if res.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("Cache-Control = %q", res.Header().Get("Cache-Control"))
		}
	}
}

func TestEmbeddedSongs(t *testing.T) {
	songs, err := song.LoadFS(songFiles, "songs")
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]string{
		"his-mercy-is-more":            "His Mercy Is More",
		"jesus-have-it-all":            "Jesus Have It All",
		"man-of-sorrows":               "Man of Sorrows",
		"only-a-holy-god":              "Only a Holy God",
		"our-god-saves":                "Our God Saves",
		"you-are-holy-prince-of-peace": "You Are Holy (Prince of Peace)",
	}
	if len(songs) != len(want) {
		t.Fatalf("embedded songs = %+v, want %d songs", songs, len(want))
	}
	for _, item := range songs {
		title, ok := want[item.Slug]
		if !ok {
			t.Errorf("embedded songs contain unexpected slug %q", item.Slug)
			continue
		}
		if item.Title != title {
			t.Errorf("embedded song %q title = %q, want %q", item.Slug, item.Title, title)
		}
	}
	for _, fixture := range []string{"amazing-grace", "chord-test", "chord-test-two", "chord-test-three", "duet-test", "grace-test", "plain-test"} {
		for _, item := range songs {
			if item.Slug == fixture {
				t.Errorf("embedded songs still contain fixture slug %q", fixture)
			}
		}
	}
}

func TestEmbeddedDuetRendersColumns(t *testing.T) {
	songs, err := song.LoadFS(songFiles, "songs")
	if err != nil {
		t.Fatal(err)
	}
	handler, err := newApp(songs)
	if err != nil {
		t.Fatal(err)
	}
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/you-are-holy-prince-of-peace?chords=on", nil))
	if res.Code != http.StatusOK {
		t.Fatalf("GET duet = %d: %s", res.Code, res.Body.String())
	}
	body := res.Body.String()
	selected := regexp.MustCompile(`(?s)<article class="lyrics is-selected[^"]*".*?</article>`).FindString(body)
	if selected == "" {
		t.Fatalf("selected lyrics article missing: %s", body)
	}
	for _, want := range []string{
		`<div class="lyric-duet" style="--lyric-columns: 2;">`,
		`<div class="lyric-legend">`,
		`<span class="lyric-legend-item" style="--part-color: var(--color-part-1);">Gentlemen</span>`,
		`<span class="lyric-legend-item" style="--part-color: var(--color-part-2);">Ladies</span>`,
		`<span class="lyric-chord">C</span>`,
		`<span class="lyric-chord">Em</span>`,
		`<span class="lyric-chord">Bm</span>`,
		`Lords`,
	} {
		if !strings.Contains(selected, want) {
			t.Fatalf("selected duet missing %q: %s", want, selected)
		}
	}
	legendIndex := strings.Index(selected, `<div class="lyric-legend">`)
	introIndex := strings.Index(selected, `<h2>Intro</h2>`)
	if legendIndex < 0 || introIndex < 0 || legendIndex > introIndex {
		t.Fatalf("duet legend is not at the top of the lyrics: legend %d intro %d", legendIndex, introIndex)
	}
	if got := strings.Count(selected, `<div class="lyric-duet-row">`); got != 16 {
		t.Fatalf("duet rows = %d, want 16", got)
	}
	if got := strings.Count(selected, `<div class="lyric-duet-cell"`); got != 32 {
		t.Fatalf("duet cells = %d, want 32", got)
	}
}

func TestEmbeddedSongRendersChordLinesAndKeyVariants(t *testing.T) {
	songs, err := song.LoadFS(songFiles, "songs")
	if err != nil {
		t.Fatal(err)
	}
	handler, err := newApp(songs)
	if err != nil {
		t.Fatal(err)
	}
	view, ok := handler.bySlug["jesus-have-it-all"]
	if !ok {
		t.Fatalf("embedded song missing from app: %+v", songs)
	}
	if len(view.options) != 12 || len(view.variants) != 12 {
		t.Fatalf("cached variants = options %d, songs %d", len(view.options), len(view.variants))
	}
	if view.originalKey != "F" {
		t.Fatalf("original key = %q, want F", view.originalKey)
	}
	if view.item.Capo != 3 {
		t.Fatalf("embedded song capo = %d, want 3", view.item.Capo)
	}
	original := view.variants["F"].Parts["intro"].ChordLines
	if !reflect.DeepEqual(original, [][]string{{"F", "Cadd4/E", "Gm7", "Bb2", "F"}}) {
		t.Fatalf("original intro chord lines = %#v", original)
	}
	for _, option := range view.options {
		variant := view.variants[option.Value]
		intro := variant.Parts["intro"].ChordLines
		instrumental := variant.Parts["instrumental"].ChordLines
		if len(intro) != 1 || len(intro[0]) != 5 || intro[0][0] != option.Value {
			t.Fatalf("variant %q intro chord lines = %#v", option.Value, intro)
		}
		if len(instrumental) != 1 || len(instrumental[0]) != 4 {
			t.Fatalf("variant %q instrumental chord lines = %#v", option.Value, instrumental)
		}
	}

	res := httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/jesus-have-it-all?chords=on", nil))
	if res.Code != http.StatusOK {
		t.Fatalf("GET /jesus-have-it-all?chords=on = %d", res.Code)
	}
	body := res.Body.String()
	for _, want := range []string{
		`<select id="song-key" name="key" aria-label="Key">`,
		`<option value="F" selected>`,
		`<h2>Intro</h2>`,
		`<span class="chord-token">F</span>`,
		`<span class="chord-token">Cadd4/E</span>`,
		`<span class="chord-token">Gm7</span>`,
		`<span class="chord-token">Bb2</span>`,
		`<h2>Instrumental</h2>`,
		`<span class="chord-token">Dm7</span>`,
		`<span class="chord-token">Csus4</span>`,
		`<input id="show-chords" type="checkbox" name="chords" value="on" checked`,
		`<input id="capo-on" type="checkbox" name="capoOn" value="on" aria-label="Apply capo">`,
		`<select id="song-capo" name="capo" aria-label="Capo" data-capo-default="3">`,
		`<option value="3" selected>3rd fret</option>`,
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("rendered page missing %q: %s", want, body)
		}
	}
	keySelect := regexp.MustCompile(`(?s)<select id="song-key".*?</select>`).FindString(body)
	if got := strings.Count(keySelect, `<option value="`); got != 12 {
		t.Fatalf("key options rendered = %d, want 12: %s", got, keySelect)
	}
	sections := regexp.MustCompile(`(?s)<section class="lyric-part is-chord-only">.*?</section>`).FindAllString(body, -1)
	seen := map[string]bool{}
	for _, section := range sections {
		switch {
		case strings.Contains(section, `<h2>Intro</h2>`):
			seen["Intro"] = true
		case strings.Contains(section, `<h2>Instrumental</h2>`):
			seen["Instrumental"] = true
		default:
			t.Fatalf("unexpected chord-only section: %q", section)
		}
		if !strings.Contains(section, `<div class="chord-progression">`) {
			t.Fatalf("chord-only section missing chord progression: %q", section)
		}
		if strings.Contains(section, "<p") {
			t.Fatalf("chord-only section rendered a lyric paragraph: %q", section)
		}
	}
	if !seen["Intro"] || !seen["Instrumental"] {
		t.Fatalf("chord-only sections missing Intro/Instrumental: %v", seen)
	}

	for _, option := range view.options {
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/jesus-have-it-all?key="+option.Value+"&chords=on", nil))
		if res.Code != http.StatusOK {
			t.Fatalf("GET key=%s = %d: %s", option.Value, res.Code, res.Body.String())
		}
		if want := `<option value="` + option.Value + `" selected>`; !strings.Contains(res.Body.String(), want) {
			t.Fatalf("key=%s page missing selected option %q", option.Value, want)
		}
	}
	res = httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/jesus-have-it-all?key=H", nil))
	if res.Code != http.StatusBadRequest {
		t.Fatalf("GET key=H = %d, want 400", res.Code)
	}
	res = httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/jesus-have-it-all?key=F&capo=3&capoOn=on&chords=on", nil))
	if res.Code != http.StatusOK {
		t.Fatalf("GET capo F/3 on = %d: %s", res.Code, res.Body.String())
	}
	capoBody := res.Body.String()
	if !strings.Contains(capoBody, `<option value="F" selected>`) {
		t.Fatalf("capo page lost sounding key F: %s", capoBody)
	}
	selected := regexp.MustCompile(`(?s)<article class="lyrics is-selected[^"]*"[^>]*>.*?</article>`).FindString(capoBody)
	if !strings.Contains(selected, `data-lyrics-key="D"`) || !strings.Contains(selected, `<span class="chord-token">D</span>`) {
		t.Fatalf("sounding F with capo 3 did not render D shapes: %q", selected)
	}
}

func TestCapoMapsSoundingKeyToShapeVariants(t *testing.T) {
	item := song.Song{
		Slug:  "capo-song",
		Title: "Capo Song",
		Key:   "F",
		Capo:  3,
		Parts: map[string]song.Part{
			"verse": {
				Label:     "Verse",
				Lines:     []string{"Sing"},
				WordLines: [][]string{{"Sing"}},
				Chords:    [][]*string{{ptr("F")}},
			},
		},
		Order: []string{"verse"},
	}
	handler, err := newApp([]song.Song{item})
	if err != nil {
		t.Fatal(err)
	}
	selectedArticle := func(t *testing.T, body string) string {
		t.Helper()
		article := regexp.MustCompile(`(?s)<article class="lyrics is-selected[^"]*"[^>]*>.*?</article>`).FindString(body)
		if article == "" {
			t.Fatalf("no selected lyrics article: %s", body)
		}
		return article
	}
	tests := []struct {
		name, path, wantKey, wantChord, wantShape string
		wantCapo                                  string
		wantToggle                                bool
	}{
		{name: "clean default is written shapes", path: "/capo-song", wantKey: `value="F" selected`, wantChord: "F", wantShape: "F", wantCapo: `value="3" selected>3rd fret`},
		{name: "capo on no key keeps original sounding key and original shapes", path: "/capo-song?capoOn=on", wantKey: `value="F" selected`, wantChord: "D", wantShape: "D", wantCapo: `value="3" selected>3rd fret`, wantToggle: true},
		{name: "sounding F capo 3 shows D shapes", path: "/capo-song?key=F&capo=3&capoOn=on", wantKey: `value="F" selected`, wantChord: "D", wantShape: "D", wantCapo: `value="3" selected>3rd fret`, wantToggle: true},
		{name: "sounding F capo 5 shows C shapes", path: "/capo-song?key=F&capo=5&capoOn=on", wantKey: `value="F" selected`, wantChord: "C", wantShape: "C", wantCapo: `value="5" selected>5th fret`, wantToggle: true},
		{name: "sounding G capo 3 shows E shapes", path: "/capo-song?key=G&capo=3&capoOn=on", wantKey: `value="G" selected`, wantChord: "E", wantShape: "E", wantCapo: `value="3" selected>3rd fret`, wantToggle: true},
		{name: "capo off shows selected sounding shapes", path: "/capo-song?key=G&capo=3", wantKey: `value="G" selected`, wantChord: "G", wantShape: "G", wantCapo: `value="3" selected>3rd fret`},
		{name: "explicit capo zero", path: "/capo-song?capo=0", wantKey: `value="F" selected`, wantChord: "F", wantShape: "F", wantCapo: `value="0" selected>No capo`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			res := httptest.NewRecorder()
			handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, tt.path, nil))
			if res.Code != http.StatusOK {
				t.Fatalf("GET %s = %d: %s", tt.path, res.Code, res.Body.String())
			}
			body := res.Body.String()
			if !strings.Contains(body, tt.wantKey) {
				t.Fatalf("key selection missing %q: %s", tt.wantKey, body)
			}
			if !strings.Contains(body, tt.wantCapo) {
				t.Fatalf("capo selection missing %q: %s", tt.wantCapo, body)
			}
			article := selectedArticle(t, body)
			if !strings.Contains(article, `data-lyrics-key="`+tt.wantShape+`"`) {
				t.Fatalf("selected article is not shape %q: %s", tt.wantShape, article)
			}
			if !strings.Contains(article, `<span class="lyric-chord">`+tt.wantChord+`</span>`) {
				t.Fatalf("selected article missing chord %q: %s", tt.wantChord, article)
			}
			checked := strings.Contains(body, `id="capo-on" type="checkbox" name="capoOn" value="on" checked`)
			if checked != tt.wantToggle {
				t.Fatalf("capo toggle checked = %v, want %v", checked, tt.wantToggle)
			}
			if !strings.Contains(body, `>F (original)</option>`) {
				t.Fatalf("sounding original key option missing: %s", body)
			}
		})
	}
}

func TestCapoRejectsInvalidValues(t *testing.T) {
	handler := testApp(t)
	for _, path := range []string{
		"/amazing-grace?capo=-1",
		"/amazing-grace?capo=13",
		"/amazing-grace?capo=abc",
		"/amazing-grace?capo=",
	} {
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, path, nil))
		if res.Code != http.StatusBadRequest || strings.TrimSpace(res.Body.String()) != "invalid capo" {
			t.Fatalf("GET %s = %d %q", path, res.Code, res.Body.String())
		}
	}
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/amazing-grace?capoOn=on&key=H", nil))
	if res.Code != http.StatusBadRequest || strings.TrimSpace(res.Body.String()) != "invalid key" {
		t.Fatalf("capo-on invalid key = %d %q", res.Code, res.Body.String())
	}
}

func TestChordTestRendersChordsOnLaterLines(t *testing.T) {
	handler := testApp(t)
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/chord-test", nil))
	if res.Code != http.StatusOK {
		t.Fatalf("GET /chord-test = %d", res.Code)
	}
	body := res.Body.String()
	for _, chordWord := range []string{
		`<span class="lyric-chord">Am</span><span class="lyric-text">gather</span>`,
		`<span class="lyric-chord">G7</span><span class="lyric-text">song</span>`,
		`<span class="lyric-chord">Fmaj7</span><span class="lyric-text">Hope</span>`,
		`<span class="lyric-chord">Dmaj9/F#</span><span class="lyric-text">home</span>`,
	} {
		if !strings.Contains(body, chordWord) {
			t.Errorf("rendered chord annotation missing %q: %s", chordWord, body)
		}
	}
}

func TestRoutesAndMethods(t *testing.T) {
	handler := testApp(t)
	for _, path := range []string{"/missing", "/amazing-grace/extra", "/amazing-grace.json", "/Amazing-Grace"} {
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, path, nil))
		if res.Code != http.StatusNotFound {
			t.Errorf("GET %s = %d, want 404", path, res.Code)
		}
	}
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/", nil))
	if res.Code != http.StatusMethodNotAllowed || res.Header().Get("Allow") != "GET, HEAD" {
		t.Fatalf("POST / = %d, Allow=%q", res.Code, res.Header().Get("Allow"))
	}
	res = httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodHead, "/amazing-grace", nil))
	if res.Code != http.StatusOK {
		t.Fatalf("HEAD = %d", res.Code)
	}
}

func TestStaticAssetsAndEscapedContent(t *testing.T) {
	handler := testApp(t)
	for path, contentType := range map[string]string{
		"/static/styles.css":  "text/css",
		"/static/htmx.min.js": "javascript",
	} {
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, path, nil))
		if res.Code != http.StatusOK || !strings.Contains(res.Header().Get("Content-Type"), contentType) {
			t.Errorf("GET %s = %d, Content-Type %q", path, res.Code, res.Header().Get("Content-Type"))
		}
	}

	res := httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/", nil))
	body := res.Body.String()
	if !strings.Contains(body, "/static/styles.css?v=") || !strings.Contains(body, "/static/htmx.min.js?v=") {
		t.Fatalf("static assets are not versioned: %s", body)
	}

	item := song.Song{Slug: "escaped", Title: `<script>alert("x")</script>`, Parts: map[string]song.Part{
		"v": {Label: "Verse", Lines: []string{`<img src=x onerror=alert(1)>`}, WordLines: [][]string{{`<img src=x onerror=alert(1)>`}}, Chords: [][]*string{{ptr(`<svg onload=alert(1)>`)}}},
	}, Order: []string{"v"}}
	application, err := newApp([]song.Song{item})
	if err != nil {
		t.Fatal(err)
	}
	res = httptest.NewRecorder()
	application.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/escaped", nil))
	if res.Code != http.StatusOK || strings.Contains(res.Body.String(), `<script>alert`) || strings.Contains(res.Body.String(), `<img src=x`) || strings.Contains(res.Body.String(), `<svg onload`) {
		t.Fatalf("unescaped output: %s", res.Body.String())
	}
}

func TestFilteredTagContext(t *testing.T) {
	handler := testApp(t)
	get := func(path string) string {
		t.Helper()
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, path, nil))
		if res.Code != http.StatusOK {
			t.Fatalf("GET %s = %d", path, res.Code)
		}
		return res.Body.String()
	}

	filteredList := get("/?tag=test")
	if !strings.Contains(filteredList, `class="song-link" href="/chord-test?tag=test"`) {
		t.Fatalf("filtered song link lost tag context: %s", filteredList)
	}
	if !strings.Contains(filteredList, `hx-trigger="change, submit"`) || !strings.Contains(filteredList, `data-native-submit`) {
		t.Fatalf("filter form lacks native submit fallback: %s", filteredList)
	}

	filteredSong := get("/chord-test?tag=test&key=D&chords=on")
	for _, want := range []string{
		`class="home-link" href="/?tag=test"`,
		`name="tag" value="test"`,
		`name="chords" value="on" checked`,
		`data-native-submit`,
	} {
		if !strings.Contains(filteredSong, want) {
			t.Fatalf("filtered song missing %q: %s", want, filteredSong)
		}
	}

	directSong := get("/chord-test")
	if !strings.Contains(directSong, `class="home-link" href="/"`) || strings.Contains(directSong, `name="tag" value=`) {
		t.Fatalf("direct song did not keep a clean context: %s", directSong)
	}

	unknownSong := get("/chord-test?tag=missing")
	if !strings.Contains(unknownSong, `class="home-link" href="/"`) || strings.Contains(unknownSong, `value="missing"`) {
		t.Fatalf("unknown tag was propagated: %s", unknownSong)
	}

	duplicateSong := get("/chord-test?tag=test&tag=test")
	if strings.Count(duplicateSong, `name="tag" value="test"`) != 1 {
		t.Fatalf("duplicate tag was not deduplicated: %s", duplicateSong)
	}

	cleanList := get("/")
	if !strings.Contains(cleanList, `class="song-link" href="/chord-test"`) || strings.Contains(cleanList, `href="/chord-test?tag=`) {
		t.Fatalf("unfiltered list did not keep clean links: %s", cleanList)
	}

	multiList := get("/?tag=test&tag=grace")
	if !strings.Contains(multiList, `class="song-link" href="/amazing-grace?tag=test&amp;tag=grace"`) {
		t.Fatalf("multi-tag song link lost context: %s", multiList)
	}
	multiSong := get("/amazing-grace?tag=test&tag=grace")
	for _, want := range []string{
		`class="home-link" href="/?tag=test&amp;tag=grace"`,
		`name="tag" value="test"`,
		`name="tag" value="grace"`,
	} {
		if !strings.Contains(multiSong, want) {
			t.Fatalf("multi-tag song missing %q: %s", want, multiSong)
		}
	}
}

func TestCacheHeaders(t *testing.T) {
	handler := testApp(t)
	tests := []struct{ path, want string }{
		{"/static/styles.css?v=" + staticVersion, "public, max-age=31536000, immutable"},
		{"/static/styles.css?v=wrong", "no-store"},
		{"/static/styles.css?v=" + staticVersion + "&v=" + staticVersion, "no-store"},
		{"/static/styles.css?v=" + staticVersion + "&extra=1", "no-store"},
		{"/static/styles.css", "no-store"},
		{"/", "no-cache"},
		{"/amazing-grace", "no-cache"},
		{"/missing", "no-cache"},
	}
	for _, tt := range tests {
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, tt.path, nil))
		if got := res.Header().Get("Cache-Control"); got != tt.want {
			t.Errorf("GET %s Cache-Control = %q, want %q", tt.path, got, tt.want)
		}
	}

	req := httptest.NewRequest(http.MethodGet, "/static/styles.css?v="+staticVersion, nil)
	req.URL.RawQuery += "&bad=%zz"
	malformedRes := httptest.NewRecorder()
	handler.ServeHTTP(malformedRes, req)
	if malformedRes.Code != http.StatusOK || malformedRes.Header().Get("Cache-Control") != "no-store" {
		t.Errorf("malformed raw query = %d, Cache-Control %q", malformedRes.Code, malformedRes.Header().Get("Cache-Control"))
	}

	for _, path := range []string{
		"/static/missing.css?v=" + staticVersion,
		"/static/rolling-numbers/",
		"/static/rolling-numbers",
	} {
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, path, nil))
		if res.Code != http.StatusNotFound || res.Header().Get("Cache-Control") != "no-store" {
			t.Errorf("GET %s = %d, Cache-Control %q", path, res.Code, res.Header().Get("Cache-Control"))
		}
	}

	res := httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/", nil))
	if res.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("POST / Cache-Control = %q", res.Header().Get("Cache-Control"))
	}
}

func TestNoChordSongRendersWithoutKeySelector(t *testing.T) {
	nc := "N.C."
	item := song.Song{
		Slug:  "nc-song",
		Title: "No chord",
		Parts: map[string]song.Part{
			"verse": {
				Label:     "Verse",
				Lines:     []string{"Wait", "then", "sing"},
				WordLines: [][]string{{"Wait", "then", "sing"}},
				Chords:    [][]*string{{&nc, nil, &nc}},
			},
		},
		Order: []string{"verse"},
	}
	handler, err := newApp([]song.Song{item})
	if err != nil {
		t.Fatal(err)
	}
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/nc-song", nil))
	body := res.Body.String()
	if res.Code != http.StatusOK {
		t.Fatalf("GET /nc-song = %d", res.Code)
	}
	for _, want := range []string{`<span class="lyric-chord">N.C.</span>`, `id="show-chords"`} {
		if !strings.Contains(body, want) {
			t.Fatalf("N.C. page missing %q: %s", want, body)
		}
	}
	if strings.Contains(body, `id="song-key"`) {
		t.Fatalf("N.C.-only song rendered a key selector: %s", body)
	}
	if strings.Contains(body, `id="song-capo"`) || strings.Contains(body, `id="capo-on"`) {
		t.Fatalf("N.C.-only song rendered capo controls: %s", body)
	}

	res = httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/nc-song?chords=on", nil))
	if strings.Contains(res.Body.String(), "chords-hidden") {
		t.Fatalf("N.C. chords remained hidden with chords=on: %s", res.Body.String())
	}
	res = httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/nc-song?key=H", nil))
	if res.Code != http.StatusOK {
		t.Fatalf("unpitched song rejected a key query: %d %q", res.Code, res.Body.String())
	}
}

func TestTagQueryPreservesCase(t *testing.T) {
	handler := testApp(t)
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/?tag=grace", nil))
	body := res.Body.String()
	if res.Code != http.StatusOK || !strings.Contains(body, `value="grace" checked`) {
		t.Fatalf("tag selection missing: %d %q", res.Code, body)
	}
	if strings.Contains(body, "Chord Test") || !strings.Contains(body, "Amazing Grace") {
		t.Fatalf("tag filter did not match: %s", body)
	}
	res = httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/?tag=GRACE", nil))
	if res.Code != http.StatusOK || !strings.Contains(res.Body.String(), "No songs match those tags.") {
		t.Fatalf("case-preserving tag filter unexpectedly matched: %s", res.Body.String())
	}
	res = httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/chord-test?tag=test", nil))
	body = res.Body.String()
	if !strings.Contains(body, `class="home-link" href="/?tag=test"`) || !strings.Contains(body, `name="tag" value="test"`) {
		t.Fatalf("song tag context was not preserved: %s", body)
	}
	res = httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/chord-test?tag=%20grace%20", nil))
	body = res.Body.String()
	if !strings.Contains(body, `class="home-link" href="/?tag=grace"`) || !strings.Contains(body, `name="tag" value="grace"`) {
		t.Fatalf("padded tag context was not normalized before rendering: %s", body)
	}
}

func TestGracefulShutdownHelper(t *testing.T) {
	if os.Getenv("WORSHIP_SHUTDOWN_HELPER") != "1" {
		t.Skip("subprocess helper")
	}
	if err := run(os.Getenv("WORSHIP_SHUTDOWN_ADDR")); err != nil {
		t.Fatalf("run: %v", err)
	}
}

func TestGracefulShutdown(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("SIGTERM smoke test requires a Unix-like host")
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := listener.Addr().String()
	listener.Close()

	var output bytes.Buffer
	cmd := exec.Command(os.Args[0], "-test.run=^TestGracefulShutdownHelper$")
	cmd.Env = append(os.Environ(), "WORSHIP_SHUTDOWN_HELPER=1", "WORSHIP_SHUTDOWN_ADDR="+addr)
	cmd.Stdout = &output
	cmd.Stderr = &output
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	finished := false
	t.Cleanup(func() {
		if !finished {
			_ = cmd.Process.Kill()
		}
	})

	client := &http.Client{Timeout: 300 * time.Millisecond}
	baseURL := "http://" + addr
	ready := false
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		res, err := client.Get(baseURL + "/healthz")
		if err == nil {
			res.Body.Close()
			if res.StatusCode == http.StatusOK {
				ready = true
				break
			}
		}
		time.Sleep(50 * time.Millisecond)
	}
	if !ready {
		t.Fatalf("helper did not become healthy: %s", output.String())
	}

	if err := cmd.Process.Signal(syscall.SIGTERM); err != nil {
		t.Fatal(err)
	}
	wait := make(chan error, 1)
	go func() { wait <- cmd.Wait() }()
	select {
	case err := <-wait:
		finished = true
		if err != nil {
			t.Fatalf("helper exit after SIGTERM: %v\n%s", err, output.String())
		}
	case <-time.After(10 * time.Second):
		t.Fatalf("helper did not exit after SIGTERM: %s", output.String())
	}

	conn, err := net.DialTimeout("tcp", addr, 300*time.Millisecond)
	if err == nil {
		conn.Close()
		t.Fatal("listener still accepts connections after shutdown")
	}
}

func TestChordLinesRenderChordOnlyPartAndAllKeyVariants(t *testing.T) {
	item := song.Song{
		Slug:  "chord-lines",
		Title: "Chord Lines",
		Key:   "C",
		Parts: map[string]song.Part{
			"intro": {Label: "Intro", ChordLines: [][]string{{"C", "G/B", "Am7", "F"}}},
			"verse": {Label: "Verse", Lines: []string{"A lyric"}},
		},
		Order: []string{"intro", "verse"},
	}
	handler, err := newApp([]song.Song{item})
	if err != nil {
		t.Fatal(err)
	}
	view := handler.bySlug["chord-lines"]
	if len(view.options) != 12 || len(view.variants) != 12 {
		t.Fatalf("cached variants = options %d, songs %d", len(view.options), len(view.variants))
	}
	for _, option := range view.options {
		variant := view.variants[option.Value]
		first := variant.Parts["intro"].ChordLines[0][0]
		if first != option.Value {
			t.Fatalf("variant %q first chord = %q", option.Value, first)
		}
	}
	if original := view.variants["C"].Parts["intro"].ChordLines[0]; !reflect.DeepEqual(original, []string{"C", "G/B", "Am7", "F"}) {
		t.Fatalf("original key chord bytes = %#v", original)
	}

	res := httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/chord-lines?key=D&chords=on", nil))
	if res.Code != http.StatusOK {
		t.Fatalf("GET /chord-lines = %d", res.Code)
	}
	body := res.Body.String()
	for _, want := range []string{
		`<h2>Intro</h2>`,
		`<div class="chord-progression">`,
		`<span class="chord-token">D</span>`,
		`<span class="chord-token">A/C#</span>`,
		`<span class="chord-token">Bm7</span>`,
		`<span class="chord-token">G</span>`,
		`A lyric`,
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("rendered page missing %q: %s", want, body)
		}
	}
	if strings.Contains(body, "<p></p>") {
		t.Fatalf("rendered page contains an empty lyric paragraph: %s", body)
	}
	section := regexp.MustCompile(`(?s)<section class="lyric-part is-chord-only">.*?</section>`).FindString(body)
	if section == "" || !strings.Contains(section, "<h2>Intro</h2>") || strings.Contains(section, "<p") {
		t.Fatalf("chord-only section = %q", section)
	}
	if !strings.Contains(body, `<section class="lyric-part">`) {
		t.Fatalf("lyric part lost its plain section class: %s", body)
	}
}

func ptr(value string) *string { return &value }

func TestKeyVariantsBuiltAtStartupAndFlagsIsolated(t *testing.T) {
	handler := testApp(t)
	view := handler.bySlug["amazing-grace"]
	if len(view.options) != 12 || len(view.variants) != 12 {
		t.Fatalf("cached variants = options %d, songs %d", len(view.options), len(view.variants))
	}
	original := ""
	for _, option := range view.options {
		if option.Selected {
			original = option.Value
		}
	}
	if original != "G" {
		t.Fatalf("original cached key = %q", original)
	}
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/amazing-grace?key=C", nil))
	if res.Code != http.StatusOK {
		t.Fatalf("GET key=C = %d", res.Code)
	}
	for _, option := range handler.bySlug["amazing-grace"].options {
		if option.Selected && option.Value != "G" {
			t.Fatalf("request mutated cached selected flags: %+v", option)
		}
	}
}
