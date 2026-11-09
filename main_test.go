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
	if len(songs) != 1 || songs[0].Slug != "amazing-grace" {
		t.Fatalf("embedded songs = %+v", songs)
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

	item := song.Song{Slug: "escaped", Title: `<script>alert("x")</script>`, Parts: map[string]song.Part{
		"v": {Label: "Verse", Lines: []string{`<img src=x onerror=alert(1)>`}},
	}, Order: []string{"v"}}
	application, err := newApp([]song.Song{item})
	if err != nil {
		t.Fatal(err)
	}
	res := httptest.NewRecorder()
	application.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/escaped", nil))
	if res.Code != http.StatusOK || strings.Contains(res.Body.String(), `<script>alert`) || strings.Contains(res.Body.String(), `<img src=x`) {
		t.Fatalf("unescaped output: %s", res.Body.String())
	}
}
