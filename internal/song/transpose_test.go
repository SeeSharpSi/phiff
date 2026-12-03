package song

import (
	"reflect"
	"strings"
	"testing"
)

func TestKeyOptions(t *testing.T) {
	s := transpositionSong("G", [][]*string{{chord("Dmaj9/F#")}})
	options := s.KeyOptions("")
	if len(options) != 12 {
		t.Fatalf("got %d options, want 12", len(options))
	}
	if options[7] != (KeyOption{Value: "G", Label: "G (original)", Selected: true, Pitch: 7}) {
		t.Fatalf("original option = %#v", options[7])
	}
	if got := s.KeyOptions("A")[9].Selected; !got {
		t.Fatal("requested key not selected")
	}

	s.Key = "Bb major"
	options = s.KeyOptions("")
	if options[10] != (KeyOption{Value: "Bb", Label: "Bb major (original)", Selected: true, Pitch: 10}) {
		t.Fatalf("flat original option = %#v", options[10])
	}
	s.Key = "F#m"
	options = s.KeyOptions("")
	if options[9].Label != "A minor" {
		t.Fatalf("minor option label = %q", options[9].Label)
	}
	s.Key = "Db"
	options = s.KeyOptions("")
	if options[1].Value != "Db" {
		t.Fatalf("original enharmonic spelling not offered: %#v", options[1])
	}
}

func TestTransposeExamples(t *testing.T) {
	tests := []struct {
		key, target, source, want string
	}{
		{"G", "A", "Dmaj9/F#", "Emaj9/G#"},
		{"C", "D", "G/B", "A/C#"},
		{"C", "F", "Em/B", "Am/E"},
		{"G", "Ab", "D/F#", "Eb/G"},
	}
	for _, tt := range tests {
		t.Run(tt.key+"-to-"+tt.target, func(t *testing.T) {
			s := transpositionSong(tt.key, [][]*string{{chord(tt.source)}})
			got, err := s.Transpose(tt.target)
			if err != nil {
				t.Fatal(err)
			}
			if value := *got.Parts["verse"].Chords[0][0]; value != tt.want {
				t.Fatalf("chord = %q, want %q", value, tt.want)
			}
			if got.Key != tt.key {
				t.Fatalf("Song.Key changed to %q", got.Key)
			}
		})
	}
}

func TestTransposePreservesAlignmentAndDoesNotMutateInput(t *testing.T) {
	input := transpositionSong("C", [][]*string{
		{chord("G/B"), nil, chord("C6/9"), chord("N.C.")},
		nil,
		{},
	})
	input.Parts["verse"] = Part{
		Label: "Verse", Lines: []string{"one two", "plain", "empty"},
		WordLines: [][]string{{"one", "two"}, nil, {}},
		Chords:    input.Parts["verse"].Chords,
	}
	got, err := input.Transpose("D")
	if err != nil {
		t.Fatal(err)
	}
	part := got.Parts["verse"]
	if *part.Chords[0][0] != "A/C#" || part.Chords[0][1] != nil || *part.Chords[0][2] != "D6/9" || *part.Chords[0][3] != "N.C." {
		t.Fatalf("chords = %#v", part.Chords)
	}
	if part.Chords[1] != nil || part.Chords[2] == nil || len(part.Chords[2]) != 0 {
		t.Fatalf("nil/empty rows changed: %#v", part.Chords)
	}
	if !reflect.DeepEqual(part.Lines, input.Parts["verse"].Lines) || !reflect.DeepEqual(part.WordLines, input.Parts["verse"].WordLines) || !reflect.DeepEqual(got.Order, input.Order) {
		t.Fatal("alignment or order changed")
	}
	if *input.Parts["verse"].Chords[0][0] != "G/B" || *input.Parts["verse"].Chords[0][2] != "C6/9" {
		t.Fatal("input chord data mutated")
	}
	if &got.Parts["verse"].Chords[0][0] == &input.Parts["verse"].Chords[0][0] {
		t.Fatal("changed chord row shares input storage")
	}
}

func TestTransposeColumns(t *testing.T) {
	guys := Column{
		Label:     "Guys",
		Lines:     []string{"I will sing to", "And worship"},
		WordLines: [][]string{{"I", "will", "sing", "to"}, {"And", "worship"}},
		Chords:    [][]*string{{chord("C"), nil, nil, nil}, {chord("G/B"), nil}},
	}
	girls := Column{Label: "Girls", Lines: []string{"You are Lord of Lords"}}
	input := Song{
		Title: "Duet",
		Key:   "G",
		Parts: map[string]Part{"chorus": {Label: "Chorus", Columns: []Column{guys, girls}}},
		Order: []string{"chorus"},
	}
	got, err := input.Transpose("A")
	if err != nil {
		t.Fatal(err)
	}
	part := got.Parts["chorus"]
	if part.Columns[0].Chords[0][0] == nil || *part.Columns[0].Chords[0][0] != "D" || part.Columns[0].Chords[1][0] == nil || *part.Columns[0].Chords[1][0] != "A/C#" {
		t.Fatalf("transposed column chords = %#v", part.Columns[0].Chords)
	}
	if part.Columns[0].Chords[0][1] != nil || part.Columns[1].Chords != nil {
		t.Fatalf("nil cells or empty column changed: %#v", part.Columns)
	}
	if *input.Parts["chorus"].Columns[0].Chords[0][0] != "C" || *input.Parts["chorus"].Columns[0].Chords[1][0] != "G/B" {
		t.Fatal("input column chords mutated")
	}
	if &got.Parts["chorus"].Columns[0].Chords[0][0] == &input.Parts["chorus"].Columns[0].Chords[0][0] {
		t.Fatal("changed column shares input storage")
	}
}

func TestTransposeWrappingAndUnicodeAccidentals(t *testing.T) {
	s := transpositionSong("B", [][]*string{{chord("B♭m/F♯")}})
	got, err := s.Transpose("C")
	if err != nil {
		t.Fatal(err)
	}
	if chord := *got.Parts["verse"].Chords[0][0]; chord != "Cbm/G" {
		t.Fatalf("wrapped chord = %q", chord)
	}

	s.Key = "F#m"
	if len(s.KeyOptions("")) != 12 {
		t.Fatal("minor source key was not recognized")
	}
}

func TestTransposeOriginalAndErrors(t *testing.T) {
	s := transpositionSong("A minor", [][]*string{{chord("Bbmaj7/F")}})
	unchanged, err := s.Transpose("A")
	if err != nil || *unchanged.Parts["verse"].Chords[0][0] != "Bbmaj7/F" {
		t.Fatalf("original key result = %#v, %v", unchanged, err)
	}
	unchanged, err = s.Transpose("")
	if err != nil || unchanged.Parts["verse"].Chords[0][0] != s.Parts["verse"].Chords[0][0] {
		t.Fatalf("empty target should return unchanged song: %v", err)
	}
	if _, err := s.Transpose("H"); err == nil {
		t.Fatal("invalid target accepted")
	}
	unsupported := transpositionSong("C", [][]*string{{chord("?"), chord("C")}})
	if _, err := unsupported.Transpose("D"); err == nil || !strings.Contains(err.Error(), "unsupported chord") {
		t.Fatalf("unsupported chord error = %v", err)
	}
}

func TestKeyOptionsAndTransposeWithoutChords(t *testing.T) {
	s := Song{Key: "C"}
	if s.KeyOptions("") != nil {
		t.Fatal("chordless song has key options")
	}
	if got, err := s.Transpose("D"); err != nil || len(got.Parts) != 0 {
		t.Fatalf("chordless song should ignore the key: %v", err)
	}
	s.Parts = map[string]Part{"verse": {Chords: [][]*string{{chord("C")}}}}
	s.Key = "H"
	if s.KeyOptions("") != nil {
		t.Fatal("unrecognized source key has options")
	}
}

func transpositionSong(key string, rows [][]*string) Song {
	return Song{
		Key: key, Order: []string{"verse", "verse"},
		Parts: map[string]Part{"verse": {Lines: []string{"line"}, Chords: rows}},
	}
}

func chord(value string) *string { return &value }

func TestTransposeChordLinesAndPreservesOriginalBytes(t *testing.T) {
	input := Song{
		Title: "Intro",
		Key:   "C",
		Order: []string{"intro"},
		Parts: map[string]Part{
			"intro": {
				Label:      "Intro",
				ChordLines: [][]string{{"G/B", "N.C.", " C6/9 ", "F"}, {"Am7", "C"}},
			},
		},
	}
	got, err := input.Transpose("D")
	if err != nil {
		t.Fatal(err)
	}
	want := [][]string{{"A/C#", "N.C.", " D6/9 ", "G"}, {"Bm7", "D"}}
	if !reflect.DeepEqual(got.Parts["intro"].ChordLines, want) {
		t.Fatalf("chordLines = %#v, want %#v", got.Parts["intro"].ChordLines, want)
	}
	if !reflect.DeepEqual(input.Parts["intro"].ChordLines, [][]string{{"G/B", "N.C.", " C6/9 ", "F"}, {"Am7", "C"}}) {
		t.Fatalf("input chordLines mutated: %#v", input.Parts["intro"].ChordLines)
	}
	original, err := input.Transpose("C")
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(original.Parts["intro"].ChordLines, input.Parts["intro"].ChordLines) {
		t.Fatalf("original key changed chordLines: %#v", original.Parts["intro"].ChordLines)
	}
	if err := input.Validate(); err != nil {
		t.Fatalf("chordLines song rejected: %v", err)
	}
}

func TestTransposeChordLineErrorsHaveContext(t *testing.T) {
	s := Song{
		Key:   "C",
		Order: []string{"intro"},
		Parts: map[string]Part{
			"intro": {Label: "Intro", ChordLines: [][]string{{"C", "?"}}},
		},
	}
	if _, err := s.Transpose("D"); err == nil || !strings.Contains(err.Error(), `part "intro" chordLines row 0 chord 1`) || !strings.Contains(err.Error(), "unsupported chord") {
		t.Fatalf("error = %v", err)
	}
}

func TestTransposeChordLinesNoChordOnlyKeepsKeyOptionsHidden(t *testing.T) {
	s := Song{
		Key:   "C",
		Order: []string{"intro"},
		Parts: map[string]Part{
			"intro": {Label: "Intro", ChordLines: [][]string{{"N.C.", "n.c."}}},
		},
	}
	if s.KeyOptions("") != nil {
		t.Fatal("N.C.-only chordLines offered key options")
	}
	got, err := s.Transpose("D")
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got.Parts["intro"].ChordLines, [][]string{{"N.C.", "n.c."}}) {
		t.Fatalf("N.C. chordLines changed: %#v", got.Parts["intro"].ChordLines)
	}
}

func TestTransposeNoChordVariants(t *testing.T) {
	s := transpositionSong("C", [][]*string{{chord("N.C"), chord("n.c."), chord("C")}})
	got, err := s.Transpose("D")
	if err != nil {
		t.Fatal(err)
	}
	chords := got.Parts["verse"].Chords[0]
	if *chords[0] != "N.C" || *chords[1] != "n.c." || *chords[2] != "D" {
		t.Fatalf("chords = %q %q %q", *chords[0], *chords[1], *chords[2])
	}
}

func TestKeyOptionsCanonicalModeSpelling(t *testing.T) {
	s := transpositionSong("Cmaj", [][]*string{{chord("C")}})
	options := s.KeyOptions("")
	if len(options) != 12 {
		t.Fatalf("options = %d", len(options))
	}
	if options[0] != (KeyOption{Value: "C", Label: "C major (original)", Selected: true, Pitch: 0}) {
		t.Fatalf("major option = %#v", options[0])
	}

	s.Key = "c minor"
	options = s.KeyOptions("")
	if len(options) != 12 {
		t.Fatalf("minor options = %d", len(options))
	}
	if options[0] != (KeyOption{Value: "C", Label: "C minor (original)", Selected: true, Pitch: 0}) {
		t.Fatalf("minor option = %#v", options[0])
	}
}

func TestDiatonicSpelling(t *testing.T) {
	tests := []struct{ key, target, source, want string }{
		{"C", "Bb", "C/F", "Bb/Eb"},
		{"D", "C#", "Ddim", "C#dim"},
		{"G", "F#", "Gdim", "F#dim"},
		{"C", "B", "Dbbm/Ab", "Cbm/G"},
		{"C", "B", "A#dim", "G##dim"},
		{"C", "D", "C/G7", "D/G7"},
		{"C", "D", "C6/9", "D6/9"},
		{"C", "D", "C/E", "D/F#"},
		{"C", "D", " C6/9 ", " D6/9 "},
		{"C", "C#", "B#", "B##"},
		{"C", "C#", "C/B#", "C#/B##"},
	}
	for _, tt := range tests {
		t.Run(tt.key+"-"+tt.target+"-"+tt.source, func(t *testing.T) {
			s := transpositionSong(tt.key, [][]*string{{chord(tt.source)}})
			got, err := s.Transpose(tt.target)
			if err != nil {
				t.Fatal(err)
			}
			if value := *got.Parts["verse"].Chords[0][0]; value != tt.want {
				t.Fatalf("chord = %q, want %q", value, tt.want)
			}
		})
	}
}

func TestTransposeOriginalPreservesSourceBytes(t *testing.T) {
	chords := []string{"Cbm/G", "Bb/Eb", "C#dim", "F#dim", "N.C.", "N.C", " C6/9 "}
	row := make([]*string, len(chords))
	for i := range chords {
		row[i] = &chords[i]
	}
	s := transpositionSong("C", [][]*string{row})
	got, err := s.Transpose("C")
	if err != nil {
		t.Fatal(err)
	}
	for i, want := range chords {
		if value := *got.Parts["verse"].Chords[0][i]; value != want {
			t.Fatalf("chord %d = %q, want %q", i, value, want)
		}
	}
}
