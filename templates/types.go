package templates

import "worship-site/internal/song"

type LyricsVariant struct {
	Key      string
	Song     song.Song
	Selected bool
}
