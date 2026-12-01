package song

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path"
	"regexp"
	"sort"
	"strings"
)

type Part struct {
	Label      string      `json:"label"`
	Lines      []string    `json:"lines"`      // Display projection of each lyric line.
	WordLines  [][]string  `json:"-"`          // Aligned with Lines; nil row means string line, nonnil empty row means empty word array.
	Chords     [][]*string `json:"-"`          // Aligned with Lines and words; nil row/cell means no chord annotation.
	ChordLines [][]string  `json:"chordLines"` // Displayed chord rows, each an ordered list of chord tokens.
}

// HasLyrics reports whether a part has at least one nonblank lyric line.
func (p Part) HasLyrics() bool {
	for _, line := range p.Lines {
		if strings.TrimSpace(line) != "" {
			return true
		}
	}
	return false
}

// IsChordOnly reports whether a part displays chords without any lyrics.
func (p Part) IsChordOnly() bool {
	return len(p.ChordLines) > 0 && !p.HasLyrics()
}

func (p *Part) UnmarshalJSON(data []byte) error {
	var decoded Part
	var raw struct {
		Label      string          `json:"label"`
		Lines      json.RawMessage `json:"lines"`
		Chords     json.RawMessage `json:"chords"`
		ChordLines json.RawMessage `json:"chordLines"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	decoded.Label = raw.Label
	var lines []json.RawMessage
	if len(raw.Lines) != 0 {
		if err := json.Unmarshal(raw.Lines, &lines); err != nil {
			return fmt.Errorf("lines must be an array: %w", err)
		}
	}
	if lines != nil {
		decoded.Lines = make([]string, len(lines))
		decoded.WordLines = make([][]string, len(lines))
	}
	for i, line := range lines {
		trimmed := bytes.TrimSpace(line)
		if len(trimmed) == 0 {
			return fmt.Errorf("line %d: missing value", i)
		}
		if trimmed[0] == '"' {
			if err := json.Unmarshal(line, &decoded.Lines[i]); err != nil {
				return fmt.Errorf("line %d: expected string", i)
			}
			continue
		}
		if trimmed[0] != '[' {
			return fmt.Errorf("line %d: expected string or array of words", i)
		}
		var words []*string
		if err := json.Unmarshal(line, &words); err != nil {
			return fmt.Errorf("line %d: invalid word array: %w", i, err)
		}
		decoded.WordLines[i] = make([]string, len(words))
		for j, word := range words {
			if word == nil {
				return fmt.Errorf("line %d word %d: expected string", i, j)
			}
			decoded.WordLines[i][j] = *word
		}
		decoded.Lines[i] = strings.Join(decoded.WordLines[i], " ")
	}
	if len(raw.ChordLines) != 0 && !bytes.Equal(bytes.TrimSpace(raw.ChordLines), []byte("null")) {
		var rows []json.RawMessage
		if err := json.Unmarshal(raw.ChordLines, &rows); err != nil {
			return fmt.Errorf("chordLines must be an array of chord rows: %w", err)
		}
		if len(rows) == 0 {
			return fmt.Errorf("chordLines must not be empty")
		}
		decoded.ChordLines = make([][]string, len(rows))
		for i, row := range rows {
			trimmedRow := bytes.TrimSpace(row)
			if len(trimmedRow) == 0 || trimmedRow[0] != '[' {
				return fmt.Errorf("chordLines row %d: expected an array of chords", i)
			}
			var cells []*string
			if err := json.Unmarshal(row, &cells); err != nil {
				return fmt.Errorf("chordLines row %d: expected an array of chords: %w", i, err)
			}
			if len(cells) == 0 {
				return fmt.Errorf("chordLines row %d: row must not be empty", i)
			}
			decoded.ChordLines[i] = make([]string, len(cells))
			for j, cell := range cells {
				if cell == nil {
					return fmt.Errorf("chordLines row %d cell %d: expected string", i, j)
				}
				if strings.TrimSpace(*cell) == "" {
					return fmt.Errorf("chordLines row %d cell %d: chord must not be blank", i, j)
				}
				decoded.ChordLines[i][j] = *cell
			}
		}
	}
	if len(raw.Chords) == 0 || bytes.Equal(bytes.TrimSpace(raw.Chords), []byte("null")) {
		*p = decoded
		return nil
	}
	var rows []json.RawMessage
	if err := json.Unmarshal(raw.Chords, &rows); err != nil {
		return fmt.Errorf("chords must be a 2D array: %w", err)
	}
	if len(rows) != len(lines) {
		return fmt.Errorf("chords row count %d does not match lines count %d", len(rows), len(lines))
	}
	decoded.Chords = make([][]*string, len(rows))
	for i, row := range rows {
		var cells []*string
		if err := json.Unmarshal(row, &cells); err != nil {
			return fmt.Errorf("chords line %d: expected null or an array of strings or nulls: %w", i, err)
		}
		if cells == nil {
			continue
		}
		if decoded.WordLines[i] == nil && len(cells) != 0 {
			return fmt.Errorf("chords line %d: plain string line accepts only null or empty array", i)
		}
		if decoded.WordLines[i] != nil && len(cells) != len(decoded.WordLines[i]) {
			return fmt.Errorf("chords line %d: got %d entries for %d words", i, len(cells), len(decoded.WordLines[i]))
		}
		decoded.Chords[i] = cells
	}
	*p = decoded
	return nil
}

func (p Part) MarshalJSON() ([]byte, error) {
	var lines any = p.Lines
	if p.WordLines != nil {
		mixed := make([]any, len(p.Lines))
		for i := range p.Lines {
			if i < len(p.WordLines) && p.WordLines[i] != nil {
				mixed[i] = p.WordLines[i]
			} else {
				mixed[i] = p.Lines[i]
			}
		}
		lines = mixed
	}
	return json.Marshal(struct {
		Label      string      `json:"label"`
		Lines      any         `json:"lines"`
		Chords     [][]*string `json:"chords,omitempty"`
		ChordLines [][]string  `json:"chordLines,omitempty"`
	}{p.Label, lines, p.Chords, p.ChordLines})
}

// MaxCapo is the highest selectable capo fret.
const MaxCapo = 12

// CapoLabel returns the selector label for a capo fret.
func CapoLabel(capo int) string {
	if capo == 0 {
		return "No capo"
	}
	return fmt.Sprintf("%d%s fret", capo, ordinalSuffix(capo))
}

func ordinalSuffix(value int) string {
	if value%100 >= 11 && value%100 <= 13 {
		return "th"
	}
	switch value % 10 {
	case 1:
		return "st"
	case 2:
		return "nd"
	case 3:
		return "rd"
	default:
		return "th"
	}
}

type Song struct {
	Slug   string          `json:"-"`
	Title  string          `json:"title"`
	Author string          `json:"author,omitempty"`
	Key    string          `json:"key,omitempty"`
	Capo   int             `json:"capo,omitempty"`
	Tags   []string        `json:"tags,omitempty"`
	Parts  map[string]Part `json:"parts"`
	Order  []string        `json:"order"`
}

var slugPattern = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)

var reservedSlugs = map[string]struct{}{
	"healthz": {},
}

func LoadDir(dir string) ([]Song, error) {
	return LoadFS(os.DirFS(dir), ".")
}

func LoadFS(fsys fs.FS, dir string) ([]Song, error) {
	entries, err := fs.ReadDir(fsys, dir)
	if err != nil {
		return nil, fmt.Errorf("read songs directory %q: %w", dir, err)
	}

	songs := make([]Song, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() || path.Ext(entry.Name()) != ".json" {
			continue
		}
		filename := path.Join(dir, entry.Name())
		slug := strings.TrimSuffix(entry.Name(), ".json")
		if !slugPattern.MatchString(slug) {
			return nil, fmt.Errorf("%s: filename must use a canonical lower-case ASCII hyphenated slug", filename)
		}
		if _, reserved := reservedSlugs[slug]; reserved {
			return nil, fmt.Errorf("%s: slug %q is reserved for routing", filename, slug)
		}
		data, err := fs.ReadFile(fsys, filename)
		if err != nil {
			return nil, fmt.Errorf("%s: read: %w", filename, err)
		}
		var item Song
		if err := json.Unmarshal(data, &item); err != nil {
			return nil, fmt.Errorf("%s: invalid JSON: %w", filename, err)
		}
		item.Slug = slug
		if err := item.Validate(); err != nil {
			return nil, fmt.Errorf("%s: %w", filename, err)
		}
		item.Key = strings.TrimSpace(item.Key)
		item.Tags = NormalizeTags(item.Tags)
		songs = append(songs, item)
	}
	sort.Slice(songs, func(i, j int) bool { return songs[i].Slug < songs[j].Slug })
	return songs, nil
}

func (s Song) Validate() error {
	if strings.TrimSpace(s.Title) == "" {
		return fmt.Errorf("title is required")
	}
	if key := strings.TrimSpace(s.Key); key != "" {
		if _, _, _, ok := parseKey(key); !ok {
			return fmt.Errorf("invalid key %q", s.Key)
		}
	}
	if s.Capo < 0 || s.Capo > MaxCapo {
		return fmt.Errorf("capo must be between 0 and %d", MaxCapo)
	}
	for _, tag := range s.Tags {
		if NormalizeTag(tag) == "" {
			return fmt.Errorf("tag must not be blank")
		}
	}
	if len(s.Parts) == 0 {
		return fmt.Errorf("parts must not be empty")
	}
	if len(s.Order) == 0 {
		return fmt.Errorf("order must not be empty")
	}
	for _, key := range s.Order {
		part, ok := s.Parts[key]
		if !ok {
			return fmt.Errorf("order references undefined part %q", key)
		}
		if !part.HasLyrics() && len(part.ChordLines) == 0 {
			return fmt.Errorf("ordered part %q must contain nonblank lyrics or chord lines", key)
		}
	}
	for partKey, part := range s.Parts {
		for lineIndex, row := range part.Chords {
			for cellIndex, chord := range row {
				if chord == nil {
					continue
				}
				if err := validateChord(*chord); err != nil {
					return fmt.Errorf("part %q line %d cell %d: %w", partKey, lineIndex, cellIndex, err)
				}
			}
		}
		if part.ChordLines != nil && len(part.ChordLines) == 0 {
			return fmt.Errorf("part %q chordLines must not be empty", partKey)
		}
		for rowIndex, row := range part.ChordLines {
			if len(row) == 0 {
				return fmt.Errorf("part %q chordLines row %d: row must not be empty", partKey, rowIndex)
			}
			for cellIndex, chord := range row {
				if err := validateChord(chord); err != nil {
					return fmt.Errorf("part %q chordLines row %d cell %d: %w", partKey, rowIndex, cellIndex, err)
				}
			}
		}
	}
	if s.hasPitchedChords() && strings.TrimSpace(s.Key) == "" {
		return fmt.Errorf("key is required when chords are provided")
	}
	return nil
}
