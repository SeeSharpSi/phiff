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

func TestPartColumnsParseAndRoundTrip(t *testing.T) {
	var part Part
	data := `{"label":"Chorus","columns":[{"label":"Guys","lines":[["I","will","sing","to"],["And","worship"]],"chords":[["C",null,null,null],["D",null]]},{"label":"Girls","lines":[["You","are","Lord","of","Lords"],["You","are","King","of","Kings"]]}]}`
	if err := json.Unmarshal([]byte(data), &part); err != nil {
		t.Fatal(err)
	}
	if part.Label != "Chorus" || len(part.Columns) != 2 || part.ColumnRows() != 2 || !part.HasLyrics() {
		t.Fatalf("part = %#v", part)
	}
	guys := part.Columns[0]
	girls := part.Columns[1]
	if guys.Label != "Guys" || girls.Label != "Girls" {
		t.Fatalf("labels = %q, %q", guys.Label, girls.Label)
	}
	if !reflect.DeepEqual(guys.Lines, []string{"I will sing to", "And worship"}) {
		t.Fatalf("guys lines = %#v", guys.Lines)
	}
	if len(guys.Chords) != 2 || guys.Chords[0][0] == nil || *guys.Chords[0][0] != "C" || guys.Chords[0][1] != nil || guys.Chords[1][0] == nil || *guys.Chords[1][0] != "D" {
		t.Fatalf("guys chords = %#v", guys.Chords)
	}
	if girls.Chords != nil || !reflect.DeepEqual(girls.Lines, []string{"You are Lord of Lords", "You are King of Kings"}) {
		t.Fatalf("girls = %#v", girls)
	}
	if line := girls.LineAt(0); line.Text != "You are Lord of Lords" || !reflect.DeepEqual(line.Words, []string{"You", "are", "Lord", "of", "Lords"}) || line.Chords != nil {
		t.Fatalf("girls line = %#v", line)
	}

	encoded, err := json.Marshal(part)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(encoded), `"columns"`) {
		t.Fatalf("encoded columns missing: %s", encoded)
	}
	var roundTrip Part
	if err := json.Unmarshal(encoded, &roundTrip); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(roundTrip.Columns, part.Columns) {
		t.Fatalf("round trip columns = %#v, want %#v", roundTrip.Columns, part.Columns)
	}
}

func TestPartRejectsMalformedColumns(t *testing.T) {
	tests := []struct{ data, want string }{
		{`{"columns":[{"label":"Guys","lines":["one"]}]}`, "at least two columns"},
		{`{"lines":["one"],"columns":[{"label":"Guys","lines":["one"]},{"label":"Girls","lines":["two"]}]}`, "cannot be combined"},
		{`{"chords":[["C"]],"columns":[{"label":"Guys","lines":[["one"]],"chords":[["C"]]},{"label":"Girls","lines":["two"]}]}`, "cannot be combined"},
		{`{"chordLines":[["C"]],"columns":[{"label":"Guys","lines":["one"]},{"label":"Girls","lines":["two"]}]}`, "cannot be combined"},
		{`{"columns":[{"label":"","lines":["one"]},{"label":"Girls","lines":["two"]}]}`, "label is required"},
		{`{"columns":[{"label":"Guys","lines":["one"]},{"label":"Guys","lines":["two"]}]}`, "duplicate label"},
		{`{"columns":[{"label":"Guys","lines":["one"]},{"label":"Girls","lines":["   "]}]}`, "lyrics are required"},
		{`{"columns":[{"label":"Guys","lines":["one"],"chordLines":[["C"]]},{"label":"Girls","lines":["two"]}]}`, "chordLines are not supported"},
		{`{"columns":[{"label":"Guys","lines":[["one","two"]],"chords":[["C"]]},{"label":"Girls","lines":["two"]}]}`, "got 1 entries"},
		{`{"columns":[{"label":"Guys","lines":["one"],"chords":["C"]},{"label":"Girls","lines":["two"]}]}`, "chords line 0"},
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

func TestColumnSongValidationAndChords(t *testing.T) {
	chord := "C"
	song := Song{
		Title: "Duet",
		Key:   "G",
		Parts: map[string]Part{
			"chorus": {
				Label: "Chorus",
				Columns: []Column{
					{Label: "Guys", Lines: []string{"I will sing to"}, WordLines: [][]string{{"I", "will", "sing", "to"}}, Chords: [][]*string{{&chord, nil, nil, nil}}},
					{Label: "Girls", Lines: []string{"You are Lord of Lords"}, WordLines: [][]string{{"You", "are", "Lord", "of", "Lords"}}},
				},
			},
		},
		Order: []string{"chorus"},
	}
	if err := song.Validate(); err != nil {
		t.Fatal(err)
	}
	if !song.HasChords() || len(song.KeyOptions("")) != 12 {
		t.Fatalf("columns were not treated as chorded: hasChords=%v options=%d", song.HasChords(), len(song.KeyOptions("")))
	}
	song.Parts["chorus"].Columns[0].Chords[0][0] = nil
	if song.HasChords() {
		t.Fatal("columns without chord cells reported chords")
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

func TestPartChordLinesRoundTripPreservesBytes(t *testing.T) {
	var part Part
	data := `{"label":"Intro","chordLines":[["D"," Aadd4/C# ","N.C.","C/G7"]]}`
	if err := json.Unmarshal([]byte(data), &part); err != nil {
		t.Fatal(err)
	}
	want := [][]string{{"D", " Aadd4/C# ", "N.C.", "C/G7"}}
	if !reflect.DeepEqual(part.ChordLines, want) || part.Lines != nil || part.HasLyrics() || !part.IsChordOnly() {
		t.Fatalf("part = %#v", part)
	}
	encoded, err := json.Marshal(part)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(encoded), `"chordLines":[["D"," Aadd4/C# ","N.C.","C/G7"]]`) {
		t.Fatalf("encoded chord lines changed bytes: %s", encoded)
	}
	var roundTrip Part
	if err := json.Unmarshal(encoded, &roundTrip); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(roundTrip.ChordLines, part.ChordLines) || roundTrip.Lines != nil {
		t.Fatalf("round trip differs: %#v", roundTrip)
	}
	if err := json.Unmarshal([]byte(`{"label":"Plain"}`), &roundTrip); err != nil {
		t.Fatal(err)
	}
	if roundTrip.ChordLines != nil || roundTrip.HasLyrics() {
		t.Fatalf("stale chord lines after decode: %#v", roundTrip)
	}
}

func TestPartAcceptsBothLinesAndChordLines(t *testing.T) {
	var part Part
	data := `{"label":"Verse","lines":[["one","two"]],"chordLines":[["D","Aadd4/C#"],["Em7","G2","D"]]}`
	if err := json.Unmarshal([]byte(data), &part); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(part.Lines, []string{"one two"}) || !reflect.DeepEqual(part.ChordLines, [][]string{{"D", "Aadd4/C#"}, {"Em7", "G2", "D"}}) {
		t.Fatalf("part = %#v", part)
	}
	if part.IsChordOnly() || !part.HasLyrics() {
		t.Fatalf("renderability flags = chordOnly %v, hasLyrics %v", part.IsChordOnly(), part.HasLyrics())
	}
	if err := json.Unmarshal([]byte(`{"chordLines":null}`), &part); err != nil {
		t.Fatal(err)
	}
	if part.ChordLines != nil {
		t.Fatalf("null chordLines = %#v", part.ChordLines)
	}
}

func TestPartRejectsMalformedChordLines(t *testing.T) {
	tests := []struct{ data, want string }{
		{`{"chordLines":[]}`, "chordLines must not be empty"},
		{`{"chordLines":{}}`, "chordLines must be an array"},
		{`{"chordLines":"C"}`, "chordLines must be an array"},
		{`{"chordLines":[[]]}`, "row 0: row must not be empty"},
		{`{"chordLines":[null]}`, "row 0: expected an array"},
		{`{"chordLines":["C"]}`, "row 0: expected an array"},
		{`{"chordLines":[[null]]}`, "row 0 cell 0: expected string"},
		{`{"chordLines":[[1]]}`, "row 0: expected an array"},
		{`{"chordLines":[[""]]}`, "row 0 cell 0: chord must not be blank"},
		{`{"chordLines":[["  "]]}`, "row 0 cell 0: chord must not be blank"},
		{`{"chordLines":[["C",[]]]}`, "row 0: expected an array"},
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

func TestChordLinesValidationKeyAndRenderability(t *testing.T) {
	chordOnly := Song{
		Title: "Chords only",
		Key:   "D",
		Parts: map[string]Part{
			"intro": {Label: "Intro", ChordLines: [][]string{{"D", "Aadd4/C#", "Em7", "G2", "D"}}},
		},
		Order: []string{"intro"},
	}
	if err := chordOnly.Validate(); err != nil {
		t.Fatalf("chord-only part rejected: %v", err)
	}
	if !chordOnly.HasChords() || len(chordOnly.KeyOptions("")) != 12 {
		t.Fatalf("chord-only part was not counted as pitched chords: %+v", chordOnly.KeyOptions(""))
	}

	missingKey := chordOnly
	missingKey.Key = ""
	if err := missingKey.Validate(); err == nil || !strings.Contains(err.Error(), "key is required") {
		t.Fatalf("missing-key chordLines error = %v", err)
	}

	blankLyrics := chordOnly
	blankLyrics.Parts = map[string]Part{
		"intro": {Label: "Intro", Lines: []string{"   "}, ChordLines: [][]string{{"D", "G"}}},
	}
	if err := blankLyrics.Validate(); err != nil {
		t.Fatalf("chord-only part with blank lines rejected: %v", err)
	}

	noChord := Song{
		Title: "No chord",
		Parts: map[string]Part{
			"intro": {Label: "Intro", ChordLines: [][]string{{"N.C.", "N.C"}}},
		},
		Order: []string{"intro"},
	}
	if err := noChord.Validate(); err != nil {
		t.Fatalf("N.C.-only chordLines rejected without a key: %v", err)
	}
	if !noChord.HasChords() || noChord.KeyOptions("") != nil {
		t.Fatal("N.C. chordLines render/key behavior is wrong")
	}

	emptyPart := chordOnly
	emptyPart.Parts = map[string]Part{"intro": {Label: "Intro"}}
	if err := emptyPart.Validate(); err == nil || !strings.Contains(err.Error(), "nonblank lyrics or chord lines") {
		t.Fatalf("empty ordered part error = %v", err)
	}
}

func TestChordLinesTokenValidationContextAndHiddenParts(t *testing.T) {
	dir := t.TempDir()
	writeSong(t, dir, "bad-chord-lines.json", `{"title":"Bad","key":"D","parts":{"v":{"label":"Intro","chordLines":[["D","?"]]}},"order":["v"]}`)
	_, err := LoadDir(dir)
	if err == nil {
		t.Fatal("bad chordLines token accepted")
	}
	for _, want := range []string{"bad-chord-lines.json", `part "v"`, "chordLines row 0 cell 1", "unsupported chord"} {
		if !strings.Contains(err.Error(), want) {
			t.Fatalf("error = %q, want containing %q", err, want)
		}
	}

	visible := Song{
		Title: "Rendered",
		Parts: map[string]Part{
			"visible": {Label: "Verse", Lines: []string{"visible"}},
			"hidden":  {Label: "Intro", ChordLines: [][]string{{"D", "G"}}},
		},
		Order: []string{"visible"},
	}
	if err := visible.Validate(); err != nil {
		t.Fatalf("hidden pitched chordLines incorrectly required a key: %v", err)
	}
	if visible.HasChords() || visible.KeyOptions("") != nil {
		t.Fatal("hidden chordLines were treated as rendered")
	}
	visible.Parts["bad"] = Part{Label: "Bad", ChordLines: [][]string{{"?"}}}
	if err := visible.Validate(); err == nil || !strings.Contains(err.Error(), `part "bad" chordLines row 0 cell 0`) {
		t.Fatalf("hidden malformed chordLines error = %v", err)
	}
}

func TestSongValidateRejectsProgrammaticEmptyChordLineRows(t *testing.T) {
	item := Song{
		Title: "Empty",
		Key:   "C",
		Parts: map[string]Part{
			"v": {Label: "Verse", ChordLines: [][]string{{"C"}, {}}},
		},
		Order: []string{"v"},
	}
	if err := item.Validate(); err == nil || !strings.Contains(err.Error(), `part "v" chordLines row 1: row must not be empty`) {
		t.Fatalf("empty chord line row error = %v", err)
	}
	item.Parts["v"] = Part{Label: "Verse", Lines: []string{"visible"}, ChordLines: [][]string{}}
	if err := item.Validate(); err == nil || !strings.Contains(err.Error(), `part "v" chordLines must not be empty`) {
		t.Fatalf("empty chord lines error = %v", err)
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

func TestPartPreservesChordsAndDefersNotationValidation(t *testing.T) {
	var part Part
	data := `{"lines":[["a","b","c","d","e","f"]],"chords":[[" C ", "N.C", "n.c.", "?", " ", "C/G7"]]}`
	if err := json.Unmarshal([]byte(data), &part); err != nil {
		t.Fatalf("part decoder rejected notation: %v", err)
	}
	want := []string{" C ", "N.C", "n.c.", "?", " ", "C/G7"}
	for i, value := range want {
		if got := *part.Chords[0][i]; got != value {
			t.Fatalf("chord %d = %q, want %q", i, got, value)
		}
	}

	item := Song{
		Title: "Notation",
		Key:   "C",
		Parts: map[string]Part{"v": part},
		Order: []string{"v"},
	}
	err := item.Validate()
	if err == nil || !strings.Contains(err.Error(), `part "v" line 0 cell 3`) || !strings.Contains(err.Error(), "unsupported chord") {
		t.Fatalf("Song.Validate error = %v", err)
	}
}

func TestValidateChordNotation(t *testing.T) {
	for _, chord := range []string{"?", "H7", "C/H", "C/", " "} {
		if err := validateChord(chord); err == nil {
			t.Fatalf("accepted malformed chord %q", chord)
		}
	}
	for _, chord := range []string{"C", "N.C", "n.c.", "C/G", "C/G7", "C6/9", "C/foo", "C/H7", " C ", "C♭m/F♯"} {
		if err := validateChord(chord); err != nil {
			t.Fatalf("rejected valid chord %q: %v", chord, err)
		}
	}
}

func TestSongValidateKeysAndNoChord(t *testing.T) {
	nc := "N.C."
	valid := Song{
		Title: "No chord",
		Parts: map[string]Part{
			"v": {Label: "Verse", Lines: []string{"a"}, WordLines: [][]string{{"a"}}, Chords: [][]*string{{&nc}}},
		},
		Order: []string{"v"},
	}
	if err := valid.Validate(); err != nil {
		t.Fatalf("N.C.-only song rejected: %v", err)
	}
	if !valid.HasChords() {
		t.Fatal("N.C. annotation was not reported as a chord")
	}
	if valid.KeyOptions("") != nil {
		t.Fatal("N.C.-only song offered key options")
	}
	if got, err := valid.Transpose("C"); err != nil || !reflect.DeepEqual(got, valid) {
		t.Fatalf("N.C.-only song should ignore the key: %v", err)
	}

	withNamed := valid
	named := "C"
	withNamed.Parts = map[string]Part{
		"v": {Label: "Verse", Lines: []string{"a"}, WordLines: [][]string{{"a"}}, Chords: [][]*string{{&named}}},
	}
	if err := withNamed.Validate(); err == nil || !strings.Contains(err.Error(), "key is required") {
		t.Fatalf("named chord without key error = %v", err)
	}

	badKey := valid
	badKey.Key = "H"
	if err := badKey.Validate(); err == nil || !strings.Contains(err.Error(), "invalid key") {
		t.Fatalf("invalid key error = %v", err)
	}

	withKey := valid
	withKey.Key = "C"
	if err := withKey.Validate(); err != nil {
		t.Fatalf("N.C.-only song with a key was rejected: %v", err)
	}
	if withKey.KeyOptions("") != nil {
		t.Fatal("N.C.-only song with a key offered transpositions")
	}
}

func TestLoadDirNormalizesTagsAndValidatesData(t *testing.T) {
	dir := t.TempDir()
	writeSong(t, dir, "tagged.json", `{"title":"Tagged","tags":[" Grace ","grace","TEST"],"parts":{"v":{"lines":["a"]}},"order":["v"]}`)
	songs, err := LoadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if got := songs[0].Tags; !reflect.DeepEqual(got, []string{"Grace", "grace", "TEST"}) {
		t.Fatalf("tags = %v", got)
	}

	for _, tt := range []struct{ name, data, want string }{
		{"bad-chord.json", `{"title":"Bad","key":"C","parts":{"v":{"lines":[["a"]],"chords":[["?"]]}},"order":["v"]}`, "unsupported chord"},
		{"bad-bass.json", `{"title":"Bad","key":"C","parts":{"v":{"lines":[["a"]],"chords":[["C/H"]]}},"order":["v"]}`, "invalid bass note"},
		{"bad-key.json", `{"title":"Bad","key":"H","parts":{"v":{"lines":["a"]}},"order":["v"]}`, "invalid key"},
		{"healthz.json", `{"title":"Reserved","parts":{"v":{"lines":["a"]}},"order":["v"]}`, "reserved"},
		{"blank-tag.json", `{"title":"Tagged","tags":[" "],"parts":{"v":{"lines":["a"]}},"order":["v"]}`, "tag must not be blank"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			dir := t.TempDir()
			writeSong(t, dir, tt.name, tt.data)
			if _, err := LoadDir(dir); err == nil || !strings.Contains(err.Error(), tt.want) {
				t.Fatalf("error = %v, want containing %q", err, tt.want)
			}
		})
	}
}

func TestRenderedOrderControlsLyricsAndPitch(t *testing.T) {
	pitched := "C"
	blankPart := Part{}
	hidden := Part{Lines: []string{"hidden"}, Chords: [][]*string{{&pitched}}}
	item := Song{
		Title: "Rendered",
		Parts: map[string]Part{"blank": blankPart, "hidden": hidden},
		Order: []string{"blank"},
	}
	if err := item.Validate(); err == nil || !strings.Contains(err.Error(), "nonblank lyrics") {
		t.Fatalf("blank ordered part error = %v", err)
	}

	item.Parts["blank"] = Part{Lines: []string{"visible"}}
	item.Order = []string{"blank"}
	if err := item.Validate(); err != nil {
		t.Fatalf("hidden pitched part incorrectly required a key: %v", err)
	}
	if item.HasChords() {
		t.Fatal("hidden chord annotation was treated as rendered")
	}
	if item.KeyOptions("") != nil {
		t.Fatal("hidden pitched chord offered key options")
	}

	item.Parts["blank"] = Part{Lines: []string{"visible"}, Chords: [][]*string{{&pitched}}}
	if err := item.Validate(); err == nil || !strings.Contains(err.Error(), "key is required") {
		t.Fatalf("visible pitched chord without key error = %v", err)
	}

	nc := "N.C"
	item.Parts["blank"] = Part{Lines: []string{"visible"}, Chords: [][]*string{{&nc}}}
	if err := item.Validate(); err != nil {
		t.Fatalf("N.C.-only ordered part rejected: %v", err)
	}
	if !item.HasChords() || item.KeyOptions("") != nil {
		t.Fatal("N.C. rendered detection is wrong")
	}

	bad := "?"
	item.Parts["hidden"] = Part{Lines: []string{"hidden"}, Chords: [][]*string{{&bad}}}
	if err := item.Validate(); err == nil || !strings.Contains(err.Error(), "unsupported chord") {
		t.Fatalf("hidden malformed annotation error = %v", err)
	}
}

func TestStaticSlugIsNotReserved(t *testing.T) {
	dir := t.TempDir()
	writeSong(t, dir, "static.json", `{"title":"Static","parts":{"v":{"lines":["a"]}},"order":["v"]}`)
	songs, err := LoadDir(dir)
	if err != nil || len(songs) != 1 || songs[0].Slug != "static" {
		t.Fatalf("static slug = %v, err %v", songs, err)
	}
}

func TestLoadDirChordErrorContext(t *testing.T) {
	dir := t.TempDir()
	writeSong(t, dir, "bad-song.json", `{"title":"Bad","key":"C","parts":{"v":{"lines":[["a"]],"chords":[["?"]]}},"order":["v"]}`)
	_, err := LoadDir(dir)
	if err == nil {
		t.Fatal("bad chord accepted")
	}
	for _, want := range []string{"bad-song.json", `part "v"`, "line 0", "cell 0", "unsupported chord"} {
		if !strings.Contains(err.Error(), want) {
			t.Fatalf("error = %q, want containing %q", err, want)
		}
	}
}

func TestSongCapoDefaultsAndValidation(t *testing.T) {
	base := `{"title":"Capo","key":"C","parts":{"v":{"lines":["a"]}},"order":["v"]`
	var omitted Song
	if err := json.Unmarshal([]byte(base+`}`), &omitted); err != nil {
		t.Fatal(err)
	}
	if omitted.Capo != 0 {
		t.Fatalf("omitted capo = %d, want 0", omitted.Capo)
	}
	if err := omitted.Validate(); err != nil {
		t.Fatalf("default capo rejected: %v", err)
	}
	for _, want := range []struct {
		json string
		capo int
	}{
		{`"capo":0`, 0},
		{`"capo":3`, 3},
		{`"capo":12`, 12},
	} {
		var item Song
		if err := json.Unmarshal([]byte(base+`,`+want.json+`}`), &item); err != nil {
			t.Fatal(err)
		}
		if item.Capo != want.capo {
			t.Fatalf("capo = %d, want %d", item.Capo, want.capo)
		}
		if err := item.Validate(); err != nil {
			t.Fatalf("capo %d rejected: %v", want.capo, err)
		}
	}
	for _, raw := range []string{`-1`, `13`, `"3"`, `3.5`} {
		var item Song
		if err := json.Unmarshal([]byte(base+`,"capo":`+raw+`}`), &item); err == nil && item.Validate() == nil {
			t.Fatalf("capo %s accepted", raw)
		}
	}
}

func TestCapoLabels(t *testing.T) {
	want := []string{
		"No capo", "1st fret", "2nd fret", "3rd fret", "4th fret", "5th fret",
		"6th fret", "7th fret", "8th fret", "9th fret", "10th fret", "11th fret", "12th fret",
	}
	for capo, label := range want {
		if got := CapoLabel(capo); got != label {
			t.Errorf("CapoLabel(%d) = %q, want %q", capo, got, label)
		}
	}
}
