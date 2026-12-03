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
	Pitch    int
}

var chromaticKeys = []struct {
	value string
	pitch int
}{
	{"C", 0}, {"C#", 1}, {"D", 2}, {"Eb", 3}, {"E", 4}, {"F", 5},
	{"F#", 6}, {"G", 7}, {"Ab", 8}, {"A", 9}, {"Bb", 10}, {"B", 11},
}

func (s Song) KeyOptions(selected string) []KeyOption {
	if !s.hasPitchedChords() {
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
		options[i] = KeyOption{Value: value, Label: label, Selected: selected == value, Pitch: key.pitch}
	}
	return options
}

// Transpose returns a shallow copy with transposed chord annotations.
func (s Song) Transpose(target string) (Song, error) {
	if target == "" || !s.hasPitchedChords() {
		return s, nil
	}
	original, sourcePitch, mode, ok := parseKey(s.Key)
	if !ok {
		return Song{}, fmt.Errorf("cannot transpose song without recognized key and chords")
	}
	options := s.KeyOptions("")
	var targetPitch int
	var targetRoot string
	valid := false
	for _, option := range options {
		if target == option.Value {
			targetRoot, _, targetPitch, valid = parseNote(option.Value)
			break
		}
	}
	if !valid {
		return Song{}, fmt.Errorf("invalid target key %q", target)
	}
	if target == original {
		return s, nil
	}
	sourceRoot, _, _, sourceOK := parseNote(original)
	if !sourceOK {
		return Song{}, fmt.Errorf("invalid source key %q", s.Key)
	}
	shift := (targetPitch - sourcePitch + 12) % 12
	letterShift := (letterIndex(targetRoot[0]) - letterIndex(sourceRoot[0]) + 7) % 7
	preferFlats := prefersFlatKey(target, targetPitch, mode == " minor")

	// Validate and prepare every chord before allocating the changed song.
	transposed := make(map[chordLocation]string)
	transposedLines := make(map[chordLineLocation]string)
	transposedColumns := make(map[columnChordLocation]string)
	for partName, part := range s.Parts {
		for rowIndex, row := range part.Chords {
			for cellIndex, chord := range row {
				if chord == nil {
					continue
				}
				value, err := transposeChord(*chord, shift, letterShift, preferFlats)
				if err != nil {
					return Song{}, fmt.Errorf("part %q line %d chord %d: %w", partName, rowIndex, cellIndex, err)
				}
				transposed[chordLocation{partName, rowIndex, cellIndex}] = value
			}
		}
		for columnIndex, column := range part.Columns {
			for rowIndex, row := range column.Chords {
				for cellIndex, chord := range row {
					if chord == nil {
						continue
					}
					value, err := transposeChord(*chord, shift, letterShift, preferFlats)
					if err != nil {
						return Song{}, fmt.Errorf("part %q column %q line %d chord %d: %w", partName, column.Label, rowIndex, cellIndex, err)
					}
					transposedColumns[columnChordLocation{partName, columnIndex, rowIndex, cellIndex}] = value
				}
			}
		}
		for rowIndex, row := range part.ChordLines {
			for cellIndex, chord := range row {
				value, err := transposeChord(chord, shift, letterShift, preferFlats)
				if err != nil {
					return Song{}, fmt.Errorf("part %q chordLines row %d chord %d: %w", partName, rowIndex, cellIndex, err)
				}
				transposedLines[chordLineLocation{partName, rowIndex, cellIndex}] = value
			}
		}
	}

	result := s
	result.Parts = make(map[string]Part, len(s.Parts))
	for name, part := range s.Parts {
		changedChords := false
		for rowIndex, row := range part.Chords {
			for cellIndex, chord := range row {
				if chord != nil && transposed[chordLocation{name, rowIndex, cellIndex}] != *chord {
					changedChords = true
				}
			}
		}
		if changedChords {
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
		changedColumnChords := false
		for columnIndex, column := range part.Columns {
			for rowIndex, row := range column.Chords {
				for cellIndex, chord := range row {
					if chord != nil && transposedColumns[columnChordLocation{name, columnIndex, rowIndex, cellIndex}] != *chord {
						changedColumnChords = true
					}
				}
			}
		}
		if changedColumnChords {
			part.Columns = append([]Column(nil), part.Columns...)
			for columnIndex := range part.Columns {
				column := &part.Columns[columnIndex]
				columnChanged := false
				for rowIndex, row := range column.Chords {
					for cellIndex, chord := range row {
						if chord != nil && transposedColumns[columnChordLocation{name, columnIndex, rowIndex, cellIndex}] != *chord {
							columnChanged = true
						}
					}
				}
				if !columnChanged {
					continue
				}
				column.Chords = append([][]*string(nil), column.Chords...)
				for rowIndex, row := range column.Chords {
					rowChanged := false
					for cellIndex, chord := range row {
						if chord != nil && transposedColumns[columnChordLocation{name, columnIndex, rowIndex, cellIndex}] != *chord {
							rowChanged = true
							break
						}
					}
					if !rowChanged {
						continue
					}
					column.Chords[rowIndex] = append([]*string(nil), row...)
					for cellIndex, chord := range column.Chords[rowIndex] {
						if chord == nil {
							continue
						}
						value := transposedColumns[columnChordLocation{name, columnIndex, rowIndex, cellIndex}]
						if value != *chord {
							column.Chords[rowIndex][cellIndex] = &value
						}
					}
				}
			}
		}
		changedLines := false
		for rowIndex, row := range part.ChordLines {
			for cellIndex, chord := range row {
				if transposedLines[chordLineLocation{name, rowIndex, cellIndex}] != chord {
					changedLines = true
				}
			}
		}
		if changedLines {
			part.ChordLines = append([][]string(nil), part.ChordLines...)
			for rowIndex, row := range part.ChordLines {
				rowChanged := false
				for cellIndex, chord := range row {
					if transposedLines[chordLineLocation{name, rowIndex, cellIndex}] != chord {
						rowChanged = true
						break
					}
				}
				if rowChanged {
					part.ChordLines[rowIndex] = append([]string(nil), row...)
					for cellIndex, chord := range part.ChordLines[rowIndex] {
						value := transposedLines[chordLineLocation{name, rowIndex, cellIndex}]
						if value != chord {
							part.ChordLines[rowIndex][cellIndex] = value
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

type chordLineLocation struct {
	part      string
	row, cell int
}

type columnChordLocation struct {
	part              string
	column, row, cell int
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
			mode = " major"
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
	var base int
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
	accidental := byte(0)
	for consumed < len(text) {
		r, size := utf8.DecodeRuneInString(text[consumed:])
		switch r {
		case '#', '♯':
			if accidental == 'b' {
				return "", 0, 0, false
			}
			root += "#"
			base++
			accidental = '#'
			consumed += size
		case 'b', '♭':
			if accidental == '#' {
				return "", 0, 0, false
			}
			root += "b"
			base--
			accidental = 'b'
			consumed += size
		default:
			return root, consumed, ((base % 12) + 12) % 12, true
		}
	}
	return root, consumed, ((base % 12) + 12) % 12, true
}

func transposeChord(chord string, shift, letterShift int, preferFlats bool) (string, error) {
	if isNoChord(chord) {
		return chord, nil
	}
	core := strings.TrimSpace(chord)
	prefix := chord[:len(chord)-len(strings.TrimLeft(chord, " \t\r\n"))]
	suffix := chord[len(strings.TrimRight(chord, " \t\r\n")):]
	root, consumed, pitch, ok := parseNote(core)
	if !ok {
		return "", fmt.Errorf("unsupported chord %q", chord)
	}
	result := spellDiatonic(root, letterShift, pitch+shift, preferFlats) + core[consumed:]
	// Only a slash followed by a terminal note is a bass. Internal forms such
	// as C6/9 and slash suffixes such as G7 remain opaque.
	if slash := strings.LastIndex(result, "/"); slash >= 0 {
		bass := result[slash+1:]
		if bassRoot, bassLen, bassPitch, bassOK := parseNote(bass); bassOK && bassLen == len(bass) {
			result = result[:slash+1] + spellDiatonic(bassRoot, letterShift, bassPitch+shift, preferFlats)
		}
	}
	return prefix + result + suffix, nil
}

var diatonicLetters = "CDEFGAB"
var letterPitches = map[byte]int{
	'C': 0,
	'D': 2,
	'E': 4,
	'F': 5,
	'G': 7,
	'A': 9,
	'B': 11,
}

func letterIndex(letter byte) int {
	switch letter {
	case 'C', 'c':
		return 0
	case 'D', 'd':
		return 1
	case 'E', 'e':
		return 2
	case 'F', 'f':
		return 3
	case 'G', 'g':
		return 4
	case 'A', 'a':
		return 5
	case 'B', 'b':
		return 6
	default:
		return 0
	}
}

func spellDiatonic(sourceRoot string, letterShift, targetPitch int, preferFlats bool) string {
	if sourceRoot == "" {
		return ""
	}
	targetLetter := diatonicLetters[(letterIndex(sourceRoot[0])+letterShift)%len(diatonicLetters)]
	natural := letterPitches[targetLetter]
	difference := (targetPitch - natural) % 12
	if difference < 0 {
		difference += 12
	}
	if difference > 6 {
		difference -= 12
	}
	if difference == 6 && preferFlats {
		difference = -6
	}
	switch {
	case difference > 0:
		return string(targetLetter) + strings.Repeat("#", difference)
	case difference < 0:
		return string(targetLetter) + strings.Repeat("b", -difference)
	default:
		return string(targetLetter)
	}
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
