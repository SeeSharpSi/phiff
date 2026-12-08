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

Songs are parsed and validated at startup from the embedded `songs/` directory. Invalid JSON, invalid keys, malformed chord symbols, blank tags, and broken references stop startup with filename context. Rebuild after editing a song. `GET /healthz` returns `ok` for deployment health checks. `SIGINT` and `SIGTERM` drain in-flight requests and stop the listener gracefully.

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

`author` and `tags` are optional. Tags are trimmed and deduplicated when loaded, preserving case; tag matching is case-sensitive. Tags feed the home page filter; selecting multiple tags matches songs with any selected tag. `parts` maps arbitrary IDs to displayed labels and line arrays. `order` selects parts and controls display order; repeated IDs repeat a part. Every ordered part must contain at least one nonblank lyric line or a nonempty `chordLines` row. Unknown part IDs, empty parts/order, blank ordered lyrics, missing titles, invalid JSON, and non-canonical filenames stop startup with filename context. Song route uses the filename slug, e.g. `jesus-have-it-all.json` is `/jesus-have-it-all`. Only the slug `healthz` is reserved for an application route.

Each part's `lines` may mix plain strings and arrays of words. Word arrays display with words joined by single spaces. A song with transposable chord annotations must include its original top-level `key`, and keys are validated at startup. Optional `chords` is a two-dimensional array aligned by line and, for word-array lines, by word:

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

Chord entries are symbols or `null`; null means no chord change at that word. Source symbols are preserved byte-for-byte. `N.C.` and `N.C` markers are preserved in their original spelling and pass through transposition unchanged. Chord roots and terminal slash basses are spelled diatonically from the source and target key letters, including double sharps and double flats; opaque suffixes such as `C/G7` and `C6/9` are preserved. A slash segment is rejected only when it is an unambiguous note token with an invalid root, such as `C/H`. Chords may be omitted or `null`; chordless songs need no `key`. If any transposable chord appears in a part referenced by `order`, `key` is required. Chords in hidden or unordered parts are still validated but do not require a key. When chords are present, row count must equal line count. Plain-string lines accept a `null` chord row or an empty array; word-array lines accept a `null` row or an array with exactly one entry per word. Word-array lines work without chords. Null lines and null words are invalid.

A part may also, or instead, use `chordLines` for displayed chord rows that are not tied to lyric words. Each outer array is one row rendered after the part label; each inner array is an ordered list of chord tokens:

```json
{
  "title": "Song title",
  "key": "D",
  "parts": {
    "intro": {
      "label": "Intro",
      "chordLines": [["D", "Aadd4/C#", "Em7", "G2", "D"]]
    },
    "verse": {
      "label": "Verse",
      "lines": ["First line"],
      "chordLines": [["D", "G", "A"]]
    }
  },
  "order": ["intro", "verse"]
}
```

Chord-only parts need no `lines`, and a part with both renders its chord rows above its lyrics. A present `chordLines` must be a nonempty array of nonempty rows containing nonblank string cells; malformed shapes stop startup with row/cell context. Every token is validated at startup with the same chord-symbol validation as word chords, and valid source bytes are preserved. Rendered `chordLines` count as chords for visibility, key requirements, and key options, including `N.C.`-only rows; they transpose once at startup with the same spelling rules as word chords. When chords are hidden, chord rows disappear and chord-only parts are hidden entirely so no empty heading remains.

A part may instead use `columns` for parallel lyric streams such as a duet. Each column has a required label and its own `lines`, plus optional `chords`:

```json
{
  "title": "Song title",
  "key": "G",
  "parts": {
    "chorus": {
      "label": "Chorus",
      "columns": [
        {
          "label": "Guys",
          "lines": [["I", "will", "sing", "to"], ["And", "worship"]],
          "chords": [["C", null, null, null], ["D", null]]
        },
        {
          "label": "Girls",
          "lines": [["You", "are", "Lord", "of", "Lords"], ["You", "are", "King", "of", "Kings"]]
        }
      ]
    }
  },
  "order": ["chorus"]
}
```

A part with `columns` cannot also use `lines`, `chords`, or `chordLines`. At least two columns are required. Labels must be nonblank and unique, every column needs at least one nonblank lyric line, and each column's `chords` follows the same word-alignment rules as a normal part. Rows align by line index, so columns may have different lengths. Columns render side by side on wide screens. On narrow screens they stack by row. Column labels appear once at the very top of the lyrics, before the first part, and each label uses a color from `--color-part-1` through `--color-part-4`; the column's lyrics use the same color. In the stacked layout, chord labels show only above the first column in each row. Column chords count for chord visibility, key requirements, and transposition.

Songs with transposable chords in their rendered order show a key selector. All transpositions are built once at startup; switching keys updates the displayed lyrics without a request or per-request transposition. Songs with only `N.C.` annotations get the chord-visibility control but no key selector or capo controls. A key query is ignored for songs without pitched rendered chords; on pitched songs an unknown key returns `400 Bad Request`. The selected key and chord visibility are kept in the URL, so links and reloads restore the same view.

## Capo

An optional top-level `capo` integer records the song's default capo fret, from `0` (no capo) through `12`. Omitted means `0`. The value is performance metadata; it never changes the stored key or chord symbols:

```json
{
  "title": "Song title",
  "key": "F",
  "capo": 3,
  "parts": {"verse": {"label": "Verse", "lines": [["Sing"]], "chords": [["F"]]}},
  "order": ["verse"]
}
```

The song answer always keeps `key` as the sounding key. Pitched songs show the key selector, a capo toggle, and a capo fret selector. The toggle defaults off. With the capo off, the displayed chord shapes match the selected key. With the capo on, the displayed shapes are shifted down by the capo fret while the key selector keeps the same sounding key: key `F` with capo `3` displays `D` shapes, and capo `5` displays `C` shapes. Turning the capo on or off never changes the key selection. Changing the key while the capo is on changes both the sounding key and the displayed shapes. Capo controls are hidden when a song has no pitched chords.

The capo and toggle submit as `capo` and `capoOn=on` in the native GET form. On a song page, absent `capo` selects the song's stored default, an explicit `capo=0` means no capo, and an invalid or out-of-range value returns `400 Bad Request` with `invalid capo`. With JavaScript, changing the capo or toggle updates the URL immediately without a request, keeps `tag`, `key`, and `chords`, preserves `history.state`, and leaves the default capo out of the URL; an explicit non-default `capo=0` stays in the URL. `capoOn` appears only while the toggle is on.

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

## Caching and shutdown

Static asset URLs include a content-derived `?v=` token. Exactly one `v` parameter equal to the startup token is served with `Cache-Control: public, max-age=31536000, immutable`. Missing, repeated, or mismatched version parameters use `no-store`; missing files and directories return `404`. HTML responses use `Cache-Control: no-cache`, and `/healthz` is `no-store`. The version token is computed once at startup from the embedded static files. `SIGINT` and `SIGTERM` stop accepting connections and drain in-flight requests before the process exits.

## Deployment

The Forgejo workflow publishes `git.skrittle.net/rebel_alliance/worship-site` with immutable commit-SHA and mutable `main` tags. The Alpine host deploys the `main` tag through its shared `autodeployctl` watcher and routes `lyrics.skrittle.net` through Caddy. See the Alpine server's `registry_deploy/apps/worship-site.md` runbook for host-specific details.
