package song

import (
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"
)

func isNoChord(chord string) bool {
	switch strings.ToUpper(strings.TrimSpace(chord)) {
	case "N.C.", "N.C":
		return true
	default:
		return false
	}
}

// validateChord checks the chord root and an unambiguous terminal slash bass
// without changing the stored annotation. Suffixes such as /G7 and /9 are
// opaque and are preserved.
func validateChord(chord string) error {
	trimmed := strings.TrimSpace(chord)
	if trimmed == "" {
		return fmt.Errorf("chord must not be blank")
	}
	if isNoChord(trimmed) {
		return nil
	}
	if _, _, _, ok := parseNote(trimmed); !ok {
		return fmt.Errorf("unsupported chord %q", trimmed)
	}
	slash := strings.LastIndex(trimmed, "/")
	if slash < 0 {
		return nil
	}
	bass := trimmed[slash+1:]
	if bass == "" {
		return fmt.Errorf("invalid bass note in %q", trimmed)
	}
	if noteLikeToken(bass) {
		if _, consumed, _, ok := parseNote(bass); !ok || consumed != len(bass) {
			return fmt.Errorf("invalid bass note %q", bass)
		}
	}
	return nil
}

// noteLikeToken identifies a single note spelling (letter plus zero or more
// accidentals), including invalid note letters. Extra suffix characters make a
// slash segment opaque, as in G7 or 9.
func noteLikeToken(value string) bool {
	if value == "" {
		return false
	}
	first, size := utf8.DecodeRuneInString(value)
	if !unicode.IsLetter(first) || first > unicode.MaxASCII {
		return false
	}
	for _, r := range value[size:] {
		if r != '#' && r != 'b' && r != '♯' && r != '♭' {
			return false
		}
	}
	return true
}

// HasChords reports whether a rendered part has any chord annotation,
// including N.C. Parts not referenced by Order are not rendered.
func (s Song) HasChords() bool {
	for _, part := range s.renderedParts() {
		for _, row := range part.Chords {
			for _, chord := range row {
				if chord != nil {
					return true
				}
			}
		}
		for _, column := range part.Columns {
			for _, row := range column.Chords {
				for _, chord := range row {
					if chord != nil {
						return true
					}
				}
			}
		}
		for _, row := range part.ChordLines {
			for _, chord := range row {
				if strings.TrimSpace(chord) != "" {
					return true
				}
			}
		}
	}
	return false
}

// hasPitchedChords reports whether a rendered part has a chord that can be
// transposed. N.C. and hidden parts do not require a key.
func (s Song) hasPitchedChords() bool {
	for _, part := range s.renderedParts() {
		for _, row := range part.Chords {
			for _, chord := range row {
				if chord != nil && !isNoChord(*chord) {
					return true
				}
			}
		}
		for _, column := range part.Columns {
			for _, row := range column.Chords {
				for _, chord := range row {
					if chord != nil && !isNoChord(*chord) {
						return true
					}
				}
			}
		}
		for _, row := range part.ChordLines {
			for _, chord := range row {
				if strings.TrimSpace(chord) != "" && !isNoChord(chord) {
					return true
				}
			}
		}
	}
	return false
}

func (s Song) renderedParts() []Part {
	if len(s.Order) == 0 {
		return nil
	}
	parts := make([]Part, 0, len(s.Order))
	for _, key := range s.Order {
		if part, ok := s.Parts[key]; ok {
			parts = append(parts, part)
		}
	}
	return parts
}
