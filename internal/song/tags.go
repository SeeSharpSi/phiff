package song

import (
	"sort"
	"strings"
)

// NormalizeTag trims surrounding space while preserving case. Empty tags are
// returned as an empty string so callers can reject or ignore them.
func NormalizeTag(tag string) string {
	return strings.TrimSpace(tag)
}

// NormalizeTags normalizes, deduplicates, and preserves the order of tags.
func NormalizeTags(tags []string) []string {
	if len(tags) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(tags))
	normalized := make([]string, 0, len(tags))
	for _, tag := range tags {
		value := NormalizeTag(tag)
		if value == "" {
			continue
		}
		if _, ok := seen[value]; ok {
			continue
		}
		seen[value] = struct{}{}
		normalized = append(normalized, value)
	}
	return normalized
}

func AllTags(songs []Song) []string {
	seen := make(map[string]struct{})
	for _, item := range songs {
		for _, tag := range item.Tags {
			if value := NormalizeTag(tag); value != "" {
				seen[value] = struct{}{}
			}
		}
	}
	tags := make([]string, 0, len(seen))
	for tag := range seen {
		tags = append(tags, tag)
	}
	sort.Strings(tags)
	return tags
}

func FilterByTags(songs []Song, selected []string) []Song {
	selected = NormalizeTags(selected)
	if len(selected) == 0 {
		return songs
	}
	wanted := make(map[string]struct{}, len(selected))
	for _, tag := range selected {
		wanted[tag] = struct{}{}
	}
	filtered := make([]Song, 0, len(songs))
	for _, item := range songs {
		for _, tag := range item.Tags {
			if _, ok := wanted[NormalizeTag(tag)]; ok {
				filtered = append(filtered, item)
				break
			}
		}
	}
	return filtered
}
