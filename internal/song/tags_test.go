package song

import (
	"reflect"
	"testing"
)

func TestAllTagsSortedAndUnique(t *testing.T) {
	songs := []Song{
		{Slug: "one", Tags: []string{"grace", "worship"}},
		{Slug: "two", Tags: []string{"worship", "test"}},
	}
	got := AllTags(songs)
	if !reflect.DeepEqual(got, []string{"grace", "test", "worship"}) {
		t.Fatalf("AllTags = %v", got)
	}
}

func TestFilterByTagsUsesAnySelectedTag(t *testing.T) {
	songs := []Song{
		{Slug: "one", Tags: []string{"grace", "worship"}},
		{Slug: "two", Tags: []string{"test"}},
		{Slug: "three"},
	}
	if got := FilterByTags(songs, nil); !reflect.DeepEqual(got, songs) {
		t.Fatalf("unfiltered songs = %v", got)
	}
	got := FilterByTags(songs, []string{"test", "worship"})
	if len(got) != 2 || got[0].Slug != "one" || got[1].Slug != "two" {
		t.Fatalf("filtered songs = %v", got)
	}
	if got := FilterByTags(songs, []string{"missing"}); len(got) != 0 {
		t.Fatalf("missing tag songs = %v", got)
	}
}

func TestTagNormalization(t *testing.T) {
	if got := NormalizeTags([]string{" Grace ", "Grace", "TEST", "test", " "}); !reflect.DeepEqual(got, []string{"Grace", "TEST", "test"}) {
		t.Fatalf("normalized tags = %v", got)
	}
	songs := []Song{
		{Slug: "one", Tags: []string{"Grace", "Worship"}},
		{Slug: "two", Tags: []string{" test "}},
	}
	if got := AllTags(songs); !reflect.DeepEqual(got, []string{"Grace", "Worship", "test"}) {
		t.Fatalf("AllTags = %v", got)
	}
	filtered := FilterByTags(songs, []string{" Grace "})
	if len(filtered) != 1 || filtered[0].Slug != "one" {
		t.Fatalf("filtered = %v", filtered)
	}
	if got := FilterByTags(songs, []string{"grace"}); len(got) != 0 {
		t.Fatalf("case-insensitive filter unexpectedly matched: %v", got)
	}
	if got := FilterByTags(songs, []string{" "}); len(got) != len(songs) {
		t.Fatalf("blank tags filtered songs: %v", got)
	}
}
