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

type LineData struct {
	Text   string
	Words  []string
	Chords []*string
}

func lineData(lines []string, wordLines [][]string, chords [][]*string, index int) LineData {
	line := LineData{Text: lines[index]}
	if index < len(wordLines) {
		line.Words = wordLines[index]
	}
	if index < len(chords) {
		line.Chords = chords[index]
	}
	return line
}

func (p Part) LineAt(index int) LineData {
	return lineData(p.Lines, p.WordLines, p.Chords, index)
}

func (c Column) LineAt(index int) LineData {
	return lineData(c.Lines, c.WordLines, c.Chords, index)
}

type Column struct {
	Label     string      `json:"label,omitempty"`
	Lines     []string    `json:"-"` // Display projection of each lyric line.
	WordLines [][]string  `json:"-"` // Aligned with Lines; nil row means string line.
	Chords    [][]*string `json:"-"` // Aligned with Lines and words.
}

// HasLyrics reports whether a column has at least one nonblank lyric line.
func (c Column) HasLyrics() bool {
	for _, line := range c.Lines {
		if strings.TrimSpace(line) != "" {
			return true
		}
	}
	return false
}

type DuetLabel struct {
	Label string
	Color int
}

// DuetLabels returns each distinct column label in song order with a stable
// theme color index.
func (s Song) DuetLabels() []DuetLabel {
	seen := make(map[string]struct{})
	labels := make([]DuetLabel, 0)
	for _, partKey := range s.Order {
		part, ok := s.Parts[partKey]
		if !ok {
			continue
		}
		for _, column := range part.Columns {
			if _, ok := seen[column.Label]; ok {
				continue
			}
			seen[column.Label] = struct{}{}
			labels = append(labels, DuetLabel{Label: column.Label, Color: len(labels)%4 + 1})
		}
	}
	return labels
}

// DuetColor returns the stable theme color index for a duet column label.
func (s Song) DuetColor(label string) int {
	for _, item := range s.DuetLabels() {
		if item.Label == label {
			return item.Color
		}
	}
	return 1
}

type Part struct {
	Label      string      `json:"label"`
	Lines      []string    `json:"lines"`      // Display projection of each lyric line.
	WordLines  [][]string  `json:"-"`          // Aligned with Lines; nil row means string line, nonnil empty row means empty word array.
	Chords     [][]*string `json:"-"`          // Aligned with Lines and words; nil row/cell means no chord annotation.
	ChordLines [][]string  `json:"chordLines"` // Displayed chord rows, each an ordered list of chord tokens.
	Columns    []Column    `json:"-"`          // Parallel lyric columns, rendered side by side.
}

// HasLyrics reports whether a part has at least one nonblank lyric line.
func (p Part) HasLyrics() bool {
	for _, column := range p.Columns {
		if column.HasLyrics() {
			return true
		}
	}
	for _, line := range p.Lines {
		if strings.TrimSpace(line) != "" {
			return true
		}
	}
	return false
}

// ColumnRows returns the number of rows needed to align every column.
func (p Part) ColumnRows() int {
	rows := 0
	for _, column := range p.Columns {
		if len(column.Lines) > rows {
			rows = len(column.Lines)
		}
	}
	return rows
}

// IsChordOnly reports whether a part displays chords without any lyrics.
func (p Part) IsChordOnly() bool {
	return len(p.ChordLines) > 0 && !p.HasLyrics()
}

func hasRawValue(raw json.RawMessage) bool {
	return len(raw) != 0 && !bytes.Equal(bytes.TrimSpace(raw), []byte("null"))
}

func decodeLines(raw json.RawMessage) ([]string, [][]string, error) {
	var lines []json.RawMessage
	if hasRawValue(raw) {
		if err := json.Unmarshal(raw, &lines); err != nil {
			return nil, nil, fmt.Errorf("lines must be an array: %w", err)
		}
	}
	if lines == nil {
		return nil, nil, nil
	}
	display := make([]string, len(lines))
	wordLines := make([][]string, len(lines))
	for i, line := range lines {
		trimmed := bytes.TrimSpace(line)
		if len(trimmed) == 0 {
			return nil, nil, fmt.Errorf("line %d: missing value", i)
		}
		if trimmed[0] == '"' {
			if err := json.Unmarshal(line, &display[i]); err != nil {
				return nil, nil, fmt.Errorf("line %d: expected string", i)
			}
			continue
		}
		if trimmed[0] != '[' {
			return nil, nil, fmt.Errorf("line %d: expected string or array of words", i)
		}
		var words []*string
		if err := json.Unmarshal(line, &words); err != nil {
			return nil, nil, fmt.Errorf("line %d: invalid word array: %w", i, err)
		}
		wordLines[i] = make([]string, len(words))
		for j, word := range words {
			if word == nil {
				return nil, nil, fmt.Errorf("line %d word %d: expected string", i, j)
			}
			wordLines[i][j] = *word
		}
		display[i] = strings.Join(wordLines[i], " ")
	}
	return display, wordLines, nil
}

func decodeChords(raw json.RawMessage, lines []string, wordLines [][]string) ([][]*string, error) {
	if !hasRawValue(raw) {
		return nil, nil
	}
	var rows []json.RawMessage
	if err := json.Unmarshal(raw, &rows); err != nil {
		return nil, fmt.Errorf("chords must be a 2D array: %w", err)
	}
	if len(rows) != len(lines) {
		return nil, fmt.Errorf("chords row count %d does not match lines count %d", len(rows), len(lines))
	}
	chords := make([][]*string, len(rows))
	for i, row := range rows {
		var cells []*string
		if err := json.Unmarshal(row, &cells); err != nil {
			return nil, fmt.Errorf("chords line %d: expected null or an array of strings or nulls: %w", i, err)
		}
		if cells == nil {
			continue
		}
		if wordLines[i] == nil && len(cells) != 0 {
			return nil, fmt.Errorf("chords line %d: plain string line accepts only null or empty array", i)
		}
		if wordLines[i] != nil && len(cells) != len(wordLines[i]) {
			return nil, fmt.Errorf("chords line %d: got %d entries for %d words", i, len(cells), len(wordLines[i]))
		}
		chords[i] = cells
	}
	return chords, nil
}

func (c *Column) UnmarshalJSON(data []byte) error {
	var raw struct {
		Label      string          `json:"label"`
		Lines      json.RawMessage `json:"lines"`
		Chords     json.RawMessage `json:"chords"`
		ChordLines json.RawMessage `json:"chordLines"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	if hasRawValue(raw.ChordLines) {
		return fmt.Errorf("chordLines are not supported inside columns")
	}
	lines, wordLines, err := decodeLines(raw.Lines)
	if err != nil {
		return err
	}
	chords, err := decodeChords(raw.Chords, lines, wordLines)
	if err != nil {
		return err
	}
	*c = Column{Label: raw.Label, Lines: lines, WordLines: wordLines, Chords: chords}
	return nil
}

func (p *Part) UnmarshalJSON(data []byte) error {
	var decoded Part
	var raw struct {
		Label      string          `json:"label"`
		Lines      json.RawMessage `json:"lines"`
		Chords     json.RawMessage `json:"chords"`
		ChordLines json.RawMessage `json:"chordLines"`
		Columns    json.RawMessage `json:"columns"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	decoded.Label = raw.Label
	if hasRawValue(raw.Columns) {
		if hasRawValue(raw.Lines) || hasRawValue(raw.Chords) || hasRawValue(raw.ChordLines) {
			return fmt.Errorf("columns cannot be combined with lines, chords, or chordLines")
		}
		if err := json.Unmarshal(raw.Columns, &decoded.Columns); err != nil {
			return fmt.Errorf("columns must be an array: %w", err)
		}
		if len(decoded.Columns) < 2 {
			return fmt.Errorf("columns must contain at least two columns")
		}
		seen := make(map[string]struct{}, len(decoded.Columns))
		for i, column := range decoded.Columns {
			label := strings.TrimSpace(column.Label)
			if label == "" {
				return fmt.Errorf("column %d: label is required", i)
			}
			if _, ok := seen[label]; ok {
				return fmt.Errorf("column %d: duplicate label %q", i, label)
			}
			seen[label] = struct{}{}
			if !column.HasLyrics() {
				return fmt.Errorf("column %q: lyrics are required", label)
			}
		}
		*p = decoded
		return nil
	}
	lines, wordLines, err := decodeLines(raw.Lines)
	if err != nil {
		return err
	}
	decoded.Lines = lines
	decoded.WordLines = wordLines
	if hasRawValue(raw.ChordLines) {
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
	chords, err := decodeChords(raw.Chords, decoded.Lines, decoded.WordLines)
	if err != nil {
		return err
	}
	decoded.Chords = chords
	*p = decoded
	return nil
}

func mixedLines(lines []string, wordLines [][]string) any {
	var result any = lines
	if wordLines != nil {
		mixed := make([]any, len(lines))
		for i := range lines {
			if i < len(wordLines) && wordLines[i] != nil {
				mixed[i] = wordLines[i]
			} else {
				mixed[i] = lines[i]
			}
		}
		result = mixed
	}
	return result
}

func (c Column) MarshalJSON() ([]byte, error) {
	return json.Marshal(struct {
		Label  string      `json:"label,omitempty"`
		Lines  any         `json:"lines"`
		Chords [][]*string `json:"chords,omitempty"`
	}{c.Label, mixedLines(c.Lines, c.WordLines), c.Chords})
}

func (p Part) MarshalJSON() ([]byte, error) {
	if len(p.Columns) > 0 {
		return json.Marshal(struct {
			Label   string   `json:"label"`
			Columns []Column `json:"columns"`
		}{p.Label, p.Columns})
	}
	return json.Marshal(struct {
		Label      string      `json:"label"`
		Lines      any         `json:"lines"`
		Chords     [][]*string `json:"chords,omitempty"`
		ChordLines [][]string  `json:"chordLines,omitempty"`
	}{p.Label, mixedLines(p.Lines, p.WordLines), p.Chords, p.ChordLines})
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
		if len(part.Columns) > 0 {
			if len(part.Columns) < 2 {
				return fmt.Errorf("part %q columns must contain at least two columns", partKey)
			}
			if len(part.Lines) > 0 || len(part.Chords) > 0 || len(part.ChordLines) > 0 {
				return fmt.Errorf("part %q columns cannot be combined with lines, chords, or chordLines", partKey)
			}
		}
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
		for columnIndex, column := range part.Columns {
			for lineIndex, row := range column.Chords {
				for cellIndex, chord := range row {
					if chord == nil {
						continue
					}
					if err := validateChord(*chord); err != nil {
						return fmt.Errorf("part %q column %d (%q) line %d cell %d: %w", partKey, columnIndex, column.Label, lineIndex, cellIndex, err)
					}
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
