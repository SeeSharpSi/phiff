package song

import (
	"fmt"
	"strings"
	"unicode/utf8"
)

// KeyOption is one available tonic for a song.
type KeyOption struct {
	Value    string
	Label    string
	Selected bool
}

var chromaticKeys = []struct {
	value string
	pitch int
}{
	{"C", 0}, {"C#", 1}, {"D", 2}, {"Eb", 3}, {"E", 4}, {"F", 5},
	{"F#", 6}, {"G", 7}, {"Ab", 8}, {"A", 9}, {"Bb", 10}, {"B", 11},
}

func (s Song) KeyOptions(selected string) []KeyOption {
	if !s.hasChords() {
		return nil
	}
	original, pitch, mode, ok := parseKey(s.Key)
	if !ok {
		return nil
	}
	if selected == "" {
		selected = original
	}
	options := make([]KeyOption, len(chromaticKeys))
	for i, key := range chromaticKeys {
		value := key.value
		if key.pitch == pitch {
			value = original
		}
		label := value
		if mode == " minor" {
			label += mode
		}
		if key.pitch == pitch {
			if mode != " minor" {
				label += mode
			}
			label += " (original)"
		}
		options[i] = KeyOption{Value: value, Label: label, Selected: selected == value}
	}
	return options
}

// Transpose returns a shallow copy with transposed chord annotations.
func (s Song) Transpose(target string) (Song, error) {
	if target == "" {
		return s, nil
	}
	original, sourcePitch, mode, ok := parseKey(s.Key)
	if !ok || !s.hasChords() {
		return Song{}, fmt.Errorf("cannot transpose song without recognized key and chords")
	}
	options := s.KeyOptions("")
	var targetPitch int
	valid := false
	for _, option := range options {
		if target == option.Value {
			_, targetPitch, _, valid = parseKey(option.Value)
			break
		}
	}
	if !valid {
		return Song{}, fmt.Errorf("invalid target key %q", target)
	}
	if target == original {
		return s, nil
	}
	shift := (targetPitch - sourcePitch + 12) % 12
	preferFlats := prefersFlatKey(target, targetPitch, mode == " minor")

	// Validate and prepare every chord before allocating the changed song.
	transposed := make(map[chordLocation]string)
	for partName, part := range s.Parts {
		for rowIndex, row := range part.Chords {
			for cellIndex, chord := range row {
				if chord == nil {
					continue
				}
				value, err := transposeChord(*chord, shift, preferFlats)
				if err != nil {
					return Song{}, fmt.Errorf("part %q line %d chord %d: %w", partName, rowIndex, cellIndex, err)
				}
				transposed[chordLocation{partName, rowIndex, cellIndex}] = value
			}
		}
	}

	result := s
	result.Parts = make(map[string]Part, len(s.Parts))
	for name, part := range s.Parts {
		changed := false
		for rowIndex, row := range part.Chords {
			for cellIndex, chord := range row {
				if chord != nil && transposed[chordLocation{name, rowIndex, cellIndex}] != *chord {
					changed = true
				}
			}
		}
		if changed {
			part.Chords = append([][]*string(nil), part.Chords...)
			for rowIndex, row := range part.Chords {
				rowChanged := false
				for cellIndex, chord := range row {
					if chord != nil && transposed[chordLocation{name, rowIndex, cellIndex}] != *chord {
						rowChanged = true
						break
					}
				}
				if rowChanged {
					part.Chords[rowIndex] = append([]*string(nil), row...)
					for cellIndex, chord := range part.Chords[rowIndex] {
						if chord == nil {
							continue
						}
						value := transposed[chordLocation{name, rowIndex, cellIndex}]
						if value != *chord {
							part.Chords[rowIndex][cellIndex] = &value
						}
					}
				}
			}
		}
		result.Parts[name] = part
	}
	return result, nil
}

type chordLocation struct {
	part      string
	row, cell int
}

func (s Song) hasChords() bool {
	for _, part := range s.Parts {
		for _, row := range part.Chords {
			for _, chord := range row {
				if chord != nil {
					return true
				}
			}
		}
	}
	return false
}

func parseKey(key string) (original string, pitch int, mode string, ok bool) {
	key = strings.TrimSpace(key)
	root, n, rootPitch, ok := parseNote(key)
	if !ok {
		return "", 0, "", false
	}
	suffix := strings.ToLower(strings.TrimSpace(key[n:]))
	switch suffix {
	case "", "major", "maj":
		if suffix != "" {
			mode = " " + strings.TrimSpace(key[n:])
		}
	case "m", "min", "minor":
		mode = " minor"
	default:
		return "", 0, "", false
	}
	return root, rootPitch, mode, true
}

func parseNote(text string) (root string, consumed, pitch int, ok bool) {
	if text == "" {
		return "", 0, 0, false
	}
	letter := text[0]
	base := -1
	switch letter {
	case 'C', 'c':
		base = 0
	case 'D', 'd':
		base = 2
	case 'E', 'e':
		base = 4
	case 'F', 'f':
		base = 5
	case 'G', 'g':
		base = 7
	case 'A', 'a':
		base = 9
	case 'B', 'b':
		base = 11
	default:
		return "", 0, 0, false
	}
	root = string([]byte{byte(strings.ToUpper(string(letter))[0])})
	consumed = 1
	if consumed < len(text) {
		switch text[consumed] {
		case '#':
			root += "#"
			base++
			consumed++
		case 'b':
			root += "b"
			base--
			consumed++
		}
	}
	if consumed < len(text) {
		r, size := utf8.DecodeRuneInString(text[consumed:])
		if r == '♯' || r == '♭' {
			if root != string([]byte{byte(strings.ToUpper(string(letter))[0])}) {
				return "", 0, 0, false
			}
			if r == '♯' {
				root += "#"
				base++
			} else {
				root += "b"
				base--
			}
			consumed += size
		}
	}
	return root, consumed, (base + 12) % 12, true
}

func transposeChord(chord string, shift int, preferFlats bool) (string, error) {
	if chord == "N.C." || chord == "N.C" {
		return chord, nil
	}
	_, consumed, pitch, ok := parseNote(chord)
	if !ok {
		return "", fmt.Errorf("unsupported chord %q", chord)
	}
	result := noteForStyle(pitch+shift, preferFlats) + chord[consumed:]
	// Only a slash followed by a terminal note is a bass. Internal forms such
	// as C6/9 remain part of the unchanged chord suffix.
	if slash := strings.LastIndex(result, "/"); slash >= 0 {
		bass := result[slash+1:]
		_, bassLen, bassPitch, bassOK := parseNote(bass)
		if bassOK && bassLen == len(bass) {
			result = result[:slash+1] + noteForStyle(bassPitch+shift, preferFlats)
		}
	}
	return result, nil
}

func noteForStyle(pitch int, preferFlats bool) string {
	pitch = (pitch%12 + 12) % 12
	if preferFlats {
		return [...]string{"C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"}[pitch]
	}
	return [...]string{"C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"}[pitch]
}

func prefersFlatKey(tonic string, pitch int, minor bool) bool {
	if strings.Contains(tonic, "b") {
		return true
	}
	if minor {
		// Common flat-side minor tonics: D, G, C, F, Bb, Eb, Ab.
		switch pitch {
		case 2, 7, 0, 5, 10, 3, 8:
			return true
		}
	}
	return tonic == "F"
}
