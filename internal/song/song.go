package song

import (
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
	Label string   `json:"label"`
	Lines []string `json:"lines"`
}

type Song struct {
	Slug   string          `json:"-"`
	Title  string          `json:"title"`
	Author string          `json:"author,omitempty"`
	Parts  map[string]Part `json:"parts"`
	Order  []string        `json:"order"`
}

var slugPattern = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)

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
		songs = append(songs, item)
	}
	sort.Slice(songs, func(i, j int) bool { return songs[i].Slug < songs[j].Slug })
	return songs, nil
}

func (s Song) Validate() error {
	if strings.TrimSpace(s.Title) == "" {
		return fmt.Errorf("title is required")
	}
	if len(s.Parts) == 0 {
		return fmt.Errorf("parts must not be empty")
	}
	if len(s.Order) == 0 {
		return fmt.Errorf("order must not be empty")
	}
	for _, key := range s.Order {
		if _, ok := s.Parts[key]; !ok {
			return fmt.Errorf("order references undefined part %q", key)
		}
	}
	return nil
}
