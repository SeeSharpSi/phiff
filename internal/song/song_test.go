package song

import (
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
