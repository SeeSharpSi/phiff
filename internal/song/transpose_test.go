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
	if options[7] != (KeyOption{Value: "G", Label: "G (original)", Selected: true}) {
		t.Fatalf("original option = %#v", options[7])
	}
	if got := s.KeyOptions("A")[9].Selected; !got {
		t.Fatal("requested key not selected")
	}

	s.Key = "Bb major"
	options = s.KeyOptions("")
	if options[10] != (KeyOption{Value: "Bb", Label: "Bb major (original)", Selected: true}) {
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

func TestTransposeWrappingAndUnicodeAccidentals(t *testing.T) {
	s := transpositionSong("B", [][]*string{{chord("B♭m/F♯")}})
	got, err := s.Transpose("C")
	if err != nil {
		t.Fatal(err)
	}
	if chord := *got.Parts["verse"].Chords[0][0]; chord != "Bm/G" {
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
	if _, err := s.Transpose("D"); err == nil {
		t.Fatal("chordless song transposed")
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
