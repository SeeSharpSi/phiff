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
