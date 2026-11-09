# Worship Site

A small server-rendered songbook. Go serves pages and local assets; templ generates HTML; htmx provides progressive navigation.

## Requirements

- Go 1.27 or newer
- Network access once to download the pinned Go module

No Node.js or frontend build tools required.

## Run

```sh
go run .
```

Open <http://localhost:8080>. Set `-addr` to change listen address or `-songs` to select song directory:

```sh
go run . -addr 127.0.0.1:9000 -songs songs
```

Song JSON loads and validates at startup. Restart server after edits.

## Add a song

Add a `lower-case-hyphenated-slug.json` file to `songs/`. Example schema:

```json
{
  "title": "Song title",
  "author": "Author name",
  "parts": {
    "v1": {"label": "Verse 1", "lines": ["First line", "Second line"]},
    "ch": {"label": "Chorus", "lines": ["Chorus line"]}
  },
  "order": ["v1", "ch", "v1"]
}
```

`author` is optional. `parts` maps arbitrary IDs to displayed labels and line arrays. `order` selects parts and controls display order; repeated IDs repeat a part. Unknown part IDs, empty parts/order, missing titles, invalid JSON, and noncanonical filenames stop startup with filename context. Song route uses filename slug, e.g. `amazing-grace.json` is `/amazing-grace`.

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
