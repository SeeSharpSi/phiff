package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"worship-site/internal/song"
)

func TestKeySelectorAndTranspositionResponses(t *testing.T) {
	handler := testApp(t)
	tests := []struct {
		name, path, hxRequest, history, want, unwanted string
		status                                         int
	}{
		{name: "original key selected", path: "/amazing-grace", want: `value="G" selected>`, status: http.StatusOK},
		{name: "selected key and transposed chord", path: "/amazing-grace?key=C", want: `value="C" selected>`, status: http.StatusOK},
		{name: "htmx partial lyrics target", path: "/amazing-grace?key=C", hxRequest: "true", want: `<div id="song-lyrics"`, status: http.StatusOK, unwanted: "<!doctype html>"},
		{name: "history restore full page", path: "/amazing-grace?key=C", hxRequest: "true", history: "true", want: `value="C" selected>`, status: http.StatusOK},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, tt.path, nil)
			if tt.hxRequest != "" {
				req.Header.Set("HX-Request", tt.hxRequest)
				req.Header.Set("HX-Request-Type", "partial")
			}
			if tt.history != "" {
				req.Header.Set("HX-History-Restore-Request", tt.history)
			}
			res := httptest.NewRecorder()
			handler.ServeHTTP(res, req)
			body := res.Body.String()
			if res.Code != tt.status || !strings.Contains(body, tt.want) {
				t.Fatalf("status/body mismatch: %d %q", res.Code, body)
			}
			if tt.unwanted != "" && strings.Contains(body, tt.unwanted) {
				t.Fatalf("response unexpectedly contains %q", tt.unwanted)
			}
			if tt.path == "/amazing-grace?key=C" && strings.Contains(tt.name, "transposed") && !strings.Contains(body, `<span class="lyric-chord">C</span><span class="lyric-text">Amazing</span>`) {
				t.Fatalf("transposed chord missing: %s", body)
			}
		})
	}
}

func TestChordToggleDefaultsOffAndPreservesSpacing(t *testing.T) {
	handler := testApp(t)
	for _, tt := range []struct {
		name, path string
		hidden     bool
		checked    bool
	}{
		{name: "default off", path: "/amazing-grace", hidden: true},
		{name: "explicit on", path: "/amazing-grace?chords=on", checked: true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			res := httptest.NewRecorder()
			handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, tt.path, nil))
			body := res.Body.String()
			if res.Code != http.StatusOK || strings.Contains(body, `class="lyrics chords-hidden"`) != tt.hidden {
				t.Fatalf("hidden class mismatch: status=%d body=%s", res.Code, body)
			}
			checked := strings.Contains(body, `<input id="show-chords" type="checkbox" name="chords" value="on" checked`)
			if checked != tt.checked {
				t.Fatalf("checked state = %v, want %v", checked, tt.checked)
			}
			if !strings.Contains(body, `class="lyric-chord"`) {
				t.Fatalf("chord markup missing: %s", body)
			}
		})
	}
}

func TestSongPageIncludesAllKeyVariants(t *testing.T) {
	handler := testApp(t)
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/amazing-grace", nil))
	body := res.Body.String()
	if res.Code != http.StatusOK {
		t.Fatalf("GET /amazing-grace = %d", res.Code)
	}
	if got := strings.Count(body, `data-lyrics-key="`); got != 12 {
		t.Fatalf("key variants = %d, want 12", got)
	}
	for _, key := range []string{"C", "D", "G"} {
		if !strings.Contains(body, `data-lyrics-key="`+key+`"`) {
			t.Errorf("missing lyrics variant %s", key)
		}
	}
	if strings.Contains(body, `hx-get="/amazing-grace"`) {
		t.Fatalf("key selector still requests backend transposition")
	}
}

func TestKeySelectorSelectsOriginalModeKey(t *testing.T) {
	bflat := "Bb"
	item := song.Song{
		Slug:  "mode-key",
		Title: "Mode key",
		Key:   "Bb major",
		Parts: map[string]song.Part{
			"verse": {
				Label:     "Verse",
				Lines:     []string{"A lyric"},
				WordLines: [][]string{{"A", "lyric"}},
				Chords:    [][]*string{{&bflat, nil}},
			},
		},
		Order: []string{"verse"},
	}
	handler, err := newApp([]song.Song{item})
	if err != nil {
		t.Fatal(err)
	}
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/mode-key", nil))
	if res.Code != http.StatusOK || !strings.Contains(res.Body.String(), `value="Bb" selected>Bb major (original)</option>`) {
		t.Fatalf("original mode key response = %d %q", res.Code, res.Body.String())
	}
}

func TestInvalidKeyReturnsBadRequestWithoutSongMarkup(t *testing.T) {
	handler := testApp(t)
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/amazing-grace?key=H", nil))
	if res.Code != http.StatusBadRequest || strings.TrimSpace(res.Body.String()) != "invalid key" {
		t.Fatalf("GET with invalid key = %d %q", res.Code, res.Body.String())
	}
	if strings.Contains(res.Body.String(), `id="song-lyrics"`) {
		t.Fatalf("invalid key rendered song markup: %s", res.Body.String())
	}
}

func TestChordlessSongHidesKeySelector(t *testing.T) {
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
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/plain-song", nil))
	if res.Code != http.StatusOK || strings.Contains(res.Body.String(), "song-key") {
		t.Fatalf("chordless song response = %d %q", res.Code, res.Body.String())
	}
	if strings.Contains(res.Body.String(), "song-capo") || strings.Contains(res.Body.String(), "capo-on") {
		t.Fatalf("chordless song rendered capo controls: %s", res.Body.String())
	}
}

func TestKeySelectorCanonicalModeLabel(t *testing.T) {
	item := song.Song{
		Slug:  "mode-spelling",
		Title: "Mode spelling",
		Key:   "Cmaj",
		Parts: map[string]song.Part{
			"verse": {Label: "Verse", Lines: []string{"A lyric"}, WordLines: [][]string{{"A", "lyric"}}, Chords: [][]*string{{ptr("C"), nil}}},
		},
		Order: []string{"verse"},
	}
	handler, err := newApp([]song.Song{item})
	if err != nil {
		t.Fatal(err)
	}
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/mode-spelling", nil))
	if res.Code != http.StatusOK || !strings.Contains(res.Body.String(), `value="C" selected>C major (original)</option>`) {
		t.Fatalf("canonical mode response = %d %q", res.Code, res.Body.String())
	}
}
