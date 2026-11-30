# Worship Site

A small server-rendered songbook. Go serves pages and local assets; templ generates HTML; htmx provides progressive navigation. Song JSON files and browser assets are embedded in the binary.

## Requirements

- Go 1.27 or newer
- Network access once to download the pinned Go module

No Node.js or frontend build tools required.

## Run

```sh
go run .
```

Open <http://localhost:8080>. Set `-addr` to change the listen address:

```sh
go run . -addr 127.0.0.1:9000
```

Songs are parsed and validated at startup from the embedded `songs/` directory. Rebuild after editing a song. `GET /healthz` returns `ok` for deployment health checks.

## Add a song

Add a `lower-case-hyphenated-slug.json` file to `songs/` and rebuild. Example schema:

```json
{
  "title": "Song title",
  "author": "Author name",
  "tags": ["grace", "communion"],
  "parts": {
    "v1": {"label": "Verse 1", "lines": ["First line", "Second line"]},
    "ch": {"label": "Chorus", "lines": ["Chorus line"]}
  },
  "order": ["v1", "ch", "v1"]
}
```

`author` and `tags` are optional. Tags feed the home page filter; selecting multiple tags matches songs with any selected tag. `parts` maps arbitrary IDs to displayed labels and line arrays. `order` selects parts and controls display order; repeated IDs repeat a part. Unknown part IDs, empty parts/order, missing titles, invalid JSON, and noncanonical filenames stop startup with filename context. Song route uses filename slug, e.g. `amazing-grace.json` is `/amazing-grace`.

Each part's `lines` may mix plain strings and arrays of words. Word arrays display with words joined by single spaces. A song with chord annotations must include its original top-level `key`. Optional `chords` is a two-dimensional array aligned by line and, for word-array lines, by word:

```json
{
  "title": "Amazing Grace",
  "author": "John Newton",
  "key": "G",
  "parts": {
    "verse": {
      "label": "Verse 1",
      "lines": ["Amazing grace, how sweet the sound", ["That", "saved", "a", "wretch", "like", "me"]],
      "chords": [null, ["G", "C", "G/B", "Am7", "D7", "G"]]
    }
  },
  "order": ["verse"]
}
```

Chord entries are named strings or `null`; null means no chord change at that word. Symbols are stored verbatim and displayed above their associated words. Chords may be omitted or `null`; chordless legacy songs need no `key`. If any non-null chord is supplied, `key` is required. When chords are present, row count must equal line count. Plain-string lines accept a `null` chord row or an empty array; word-array lines accept a `null` row or an array with exactly one entry per word. Word-array lines work without chords. Null lines and null words are invalid.

Songs with chord annotations show a key selector. Choosing a key transposes displayed chords while preserving the song's stored original key. The selected key is in the URL as `?key=...`, so links, reloads, and browser history restore the same transposition. Invalid keys return HTTP 400.

## Container

```sh
docker build -t worship-site .
docker run --rm -p 127.0.0.1:8080:8080 worship-site
```

The container listens on `0.0.0.0:8080` internally. The production host publishes it on loopback only.

## Develop

```sh
go test ./...
go vet ./...
go build ./...
```

Templates live in `templates/` and generated Go files are checked in. Regenerate after editing `.templ` files:

```sh
go run github.com/a-h/templ/cmd/templ@v0.3.1100 generate
```

The only application Go dependency is `github.com/a-h/templ` v0.3.1100. htmx v4.0.1 is vendored at `static/htmx.min.js` from [jsDelivr](https://cdn.jsdelivr.net/npm/htmx.org@4.0.1/dist/htmx.min.js), with its license in `static/htmx.LICENSE`. SHA-384: `429f6b742f07ec4a8ea17fa74743f744f1b63688e2faa7702651a97f3c1026c7cea69dec1b021d48ff713b7f94944867`.

All styling lives in `static/styles.css`; colors use custom properties. CSS uses native nesting as documented by [MDN](https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_nesting/Using_CSS_nesting).

## Deployment

The Forgejo workflow publishes `git.skrittle.net/rebel_alliance/worship-site` with immutable commit-SHA and mutable `main` tags. The Alpine host deploys the `main` tag through its shared `autodeployctl` watcher and routes `lyrics.skrittle.net` through Caddy. See the Alpine server's `registry_deploy/apps/worship-site.md` runbook for host-specific details.
