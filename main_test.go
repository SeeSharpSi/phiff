package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"worship-site/internal/song"
)

func testApp(t *testing.T) *app {
	t.Helper()
	songs, err := song.LoadDir("songs")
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
	for _, slug := range []string{"amazing-grace", "chord-test"} {
		found := false
		for _, item := range songs {
			if item.Slug == slug {
				found = true
				break
			}
		}
		if !found {
			t.Errorf("embedded songs missing slug %q: %+v", slug, songs)
		}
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

func ptr(value string) *string { return &value }
