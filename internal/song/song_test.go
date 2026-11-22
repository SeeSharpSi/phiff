package song

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestLoadDirSortsAndPreservesRepeatedOrder(t *testing.T) {
	dir := t.TempDir()
	writeSong(t, dir, "z-song.json", `{"title":"Z","parts":{"verse":{"label":"Verse","lines":["one"]}},"order":["verse","verse"]}`)
	writeSong(t, dir, "a-song.json", `{"title":"A","parts":{"chorus":{"label":"Chorus","lines":["two"]}},"order":["chorus"]}`)
	songs, err := LoadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	got := []string{songs[0].Slug, songs[1].Slug}
	if !reflect.DeepEqual(got, []string{"a-song", "z-song"}) {
		t.Fatalf("slugs = %v", got)
	}
	if len(songs[1].Order) != 2 || songs[1].Order[0] != "verse" || songs[1].Order[1] != "verse" {
		t.Fatalf("order = %v", songs[1].Order)
	}
}

func TestPartMixedLinesAndChords(t *testing.T) {
	var part Part
	data := `{"label":"Verse","lines":["plain",["When","we","sing"],[],["now"]],"chords":[null,[null,"Am7",null],[],["G/B"]]}`
	if err := json.Unmarshal([]byte(data), &part); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(part.Lines, []string{"plain", "When we sing", "", "now"}) {
		t.Fatalf("Lines = %#v", part.Lines)
	}
	if part.WordLines == nil || part.WordLines[0] != nil || !reflect.DeepEqual(part.WordLines[1], []string{"When", "we", "sing"}) || part.WordLines[2] == nil {
		t.Fatalf("WordLines = %#v", part.WordLines)
	}
	if part.Chords[0] != nil || len(part.Chords[1]) != 3 || part.Chords[1][0] != nil || part.Chords[1][1] == nil || *part.Chords[1][1] != "Am7" || part.Chords[1][2] != nil || part.Chords[3][0] == nil || *part.Chords[3][0] != "G/B" {
		t.Fatalf("Chords = %#v", part.Chords)
	}
	encoded, err := json.Marshal(part)
	if err != nil {
		t.Fatal(err)
	}
	var roundTrip Part
	if err := json.Unmarshal(encoded, &roundTrip); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(part.Lines, roundTrip.Lines) || !reflect.DeepEqual(part.WordLines, roundTrip.WordLines) || !reflect.DeepEqual(part.Chords, roundTrip.Chords) {
		t.Fatalf("round trip differs: %#v", roundTrip)
	}
}

func TestPartFullWordLinesWithoutChords(t *testing.T) {
	var part Part
	if err := json.Unmarshal([]byte(`{"lines":[["one","two"],[]]}`), &part); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(part.Lines, []string{"one two", ""}) || part.Chords != nil {
		t.Fatalf("part = %#v", part)
	}
}

func TestPartDecodeTwiceAndLegacyNullLines(t *testing.T) {
	var part Part
	if err := json.Unmarshal([]byte(`{"lines":[["old"]],"chords":[["C"]]}`), &part); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(`{"label":"Legacy","lines":null}`), &part); err != nil {
		t.Fatal(err)
	}
	if part.Label != "Legacy" || part.Lines != nil || part.WordLines != nil || part.Chords != nil {
		t.Fatalf("stale fields after second decode: %#v", part)
	}
	encoded, err := json.Marshal(Part{})
	if err != nil {
		t.Fatal(err)
	}
	var zero Part
	if err := json.Unmarshal(encoded, &zero); err != nil {
		t.Fatal(err)
	}
	if zero.Lines != nil || zero.WordLines != nil || zero.Chords != nil {
		t.Fatalf("zero-value round trip = %#v", zero)
	}
}

func TestPartRejectsMalformedLinesAndChords(t *testing.T) {
	tests := []struct{ data, want string }{
		{`{"lines":[null]}`, "line 0"},
		{`{"lines":[["ok",null]]}`, "line 0 word 1"},
		{`{"lines":[["a"]],"chords":[]}`, "row count"},
		{`{"lines":["plain"],"chords":[["C"]]}`, "plain string line"},
		{`{"lines":[["a"]],"chords":[[1]]}`, "chords line 0"},
		{`{"lines":[["a"]],"chords":[[" "]]}`, "must not be blank"},
		{`{"lines":[["a","b"]],"chords":[["C"]]}`, "got 1 entries"},
	}
	for _, tt := range tests {
		t.Run(tt.want, func(t *testing.T) {
			var part Part
			err := json.Unmarshal([]byte(tt.data), &part)
			if err == nil || !strings.Contains(err.Error(), tt.want) {
				t.Fatalf("error = %v, want %q", err, tt.want)
			}
		})
	}
}

func TestLoadDirAddsFilenameToChordErrors(t *testing.T) {
	dir := t.TempDir()
	writeSong(t, dir, "bad-song.json", `{"title":"Title","parts":{"v":{"lines":[["one"]],"chords":[[]]}},"order":["v"]}`)
	_, err := LoadDir(dir)
	if err == nil || !strings.Contains(err.Error(), "bad-song.json") || !strings.Contains(err.Error(), "chords line 0") {
		t.Fatalf("error = %v", err)
	}
}

func TestSongKeyRequiredForNamedChordsAndRoundTrips(t *testing.T) {
	data := `{"title":"Title","key":"Bb major","parts":{"v":{"lines":[["one","two","three","four","five"]],"chords":[["C","Am7","G/B","Bbmaj7","F#sus4"]]}},"order":["v"]}`
	var item Song
	if err := json.Unmarshal([]byte(data), &item); err != nil {
		t.Fatal(err)
	}
	if err := item.Validate(); err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(item)
	if err != nil {
		t.Fatal(err)
	}
	var roundTrip Song
	if err := json.Unmarshal(encoded, &roundTrip); err != nil {
		t.Fatal(err)
	}
	if roundTrip.Key != "Bb major" || !reflect.DeepEqual(item.Parts["v"].Chords, roundTrip.Parts["v"].Chords) {
		t.Fatalf("round trip differs: %#v", roundTrip)
	}

	var missingKey Song
	if err := json.Unmarshal([]byte(strings.Replace(data, `,"key":"Bb major"`, "", 1)), &missingKey); err != nil {
		t.Fatal(err)
	}
	if err := missingKey.Validate(); err == nil || !strings.Contains(err.Error(), "key is required") {
		t.Fatalf("missing-key validation error = %v", err)
	}
}

func TestSongLegacyWithoutChordsNeedsNoKey(t *testing.T) {
	var item Song
	if err := json.Unmarshal([]byte(`{"title":"Legacy","parts":{"v":{"lines":["line"]}},"order":["v"]}`), &item); err != nil {
		t.Fatal(err)
	}
	if err := item.Validate(); err != nil {
		t.Fatal(err)
	}
}

func TestLoadDirReportsInvalidFiles(t *testing.T) {
	tests := []struct{ name, data, want string }{
		{"Bad_slug.json", `{"title":"Title","parts":{"v":{}},"order":["v"]}`, "canonical"},
		{"invalid.json", `{`, "invalid JSON"},
		{"missing-title.json", `{"parts":{"v":{}},"order":["v"]}`, "title is required"},
		{"empty-parts.json", `{"title":"Title","parts":{},"order":["v"]}`, "parts must not be empty"},
		{"empty-order.json", `{"title":"Title","parts":{"v":{}},"order":[]}`, "order must not be empty"},
		{"undefined.json", `{"title":"Title","parts":{"v":{}},"order":["x"]}`, `undefined part "x"`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			dir := t.TempDir()
			writeSong(t, dir, tt.name, tt.data)
			_, err := LoadDir(dir)
			if err == nil || !strings.Contains(err.Error(), tt.want) {
				t.Fatalf("error = %v, want containing %q", err, tt.want)
			}
		})
	}
}

func writeSong(t *testing.T, dir, name, data string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), []byte(data), 0o600); err != nil {
		t.Fatal(err)
	}
}
