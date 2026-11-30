package song

import "sort"

func AllTags(songs []Song) []string {
	seen := make(map[string]struct{})
	for _, item := range songs {
		for _, tag := range item.Tags {
			seen[tag] = struct{}{}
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
			if _, ok := wanted[tag]; ok {
				filtered = append(filtered, item)
				break
			}
		}
	}
	return filtered
}
