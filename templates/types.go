package templates

import (
	"strconv"

	"worship-site/internal/song"
)

type LyricsVariant struct {
	Key      string
	Pitch    int
	Song     song.Song
	Selected bool
}

// CapoOption is one selectable capo fret.
type CapoOption struct {
	Value    string
	Label    string
	Selected bool
}

// CapoOptions returns every capo choice with the stored fret selected.
func CapoOptions(selected int) []CapoOption {
	if selected < 0 || selected > song.MaxCapo {
		selected = 0
	}
	options := make([]CapoOption, 0, song.MaxCapo+1)
	for value := 0; value <= song.MaxCapo; value++ {
		options = append(options, CapoOption{
			Value:    strconv.Itoa(value),
			Label:    song.CapoLabel(value),
			Selected: value == selected,
		})
	}
	return options
}
