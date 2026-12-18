# Swarify backend contract

Swarify's frontend talks to a backend **you** provide. This document is
the whole contract: three GET endpoints, JSON in and out, no auth
assumed. Implement them against a catalogue you have the rights to use,
then set the URLs in `public/config/app-config.xml`:

```xml
<api base="/api/music" stream="/api/stream" lyrics="/api/lyrics"/>
```

`lyrics` is optional. Leaving any of them empty disables that part of
the UI gracefully (library and playlists keep working offline).

Keep API keys and secrets server-side. The browser only ever sees the
URLs above.

## Track object

Most responses are built from track objects. Only `id` and `title` are
required; everything else improves the UI when present.

```json
{
  "id": "track-123",
  "kind": "song",
  "title": "Song title",
  "artists": "Singer One, Singer Two",
  "singer": "Singer One",
  "writer": "Writer name",
  "composer": "Composer name",
  "album": "Album name",
  "duration": 214,
  "thumbnail": "https://images.example.com/cover.jpg",
  "artwork": "https://images.example.com/cover-large.jpg",
  "mood": "chill",
  "language": "Hindi",
  "year": 2024,
  "isTrending": true
}
```

Notes:

- `id` must be a string of letters, digits, `:`, `_` or `-`, up to 60
  characters. It is passed back to your stream endpoint as `?v=<id>`
  and stored in the user's local library, so keep IDs stable.
- `duration` is in seconds. `thumbnail` / `artwork` must be `http(s)`
  URLs.
- Non-song results (albums, artists, playlists) use
  `"kind": "album" | "artist" | "playlist"` plus a `browseId` string;
  tapping one calls `op=browse&id=<browseId>`. A common convention is
  `"<source>-<kind>-<id>"`, since the UI shows the middle segment as
  the collection type.

## JSON endpoint (`base`)

All requests are `GET <base>?op=<operation>&...` and must return JSON
with a 2xx status. Any non-2xx or invalid JSON is treated as "couldn't
load" and shown as a retryable error, so return clean JSON errors of
your own choosing.

| Operation | Parameters | Response |
| --- | --- | --- |
| `home` | — | `{ "quickPicks": [track…], "shelves": [{ "title": "…", "items": [track…] }] }` |
| `discover` | — | `{ "trendingQueries": ["…"], "trending": [track…], "artists": [item…], "albums": [item…], "newReleases": [item…] }` |
| `search` | `q`, `filter` = `songs`\|`albums`\|`artists`\|`playlists`, `page` | `[track or item…]` |
| `suggest` | `q` | `["suggestion", …]` (strings; failures are ignored) |
| `mood` | `id` (from app-config.xml), `page` | `{ "title": "…", "description": "…", "items": [track…] }` |
| `browse` | `id` (a `browseId`) | `{ "title": "…", "subtitle": "…", "thumbnail": "…", "items": [track…] }` |
| `trending` | — | `[track…]` |
| `radio` | `id` (a track id) | `[track…]` related to that track |

Behaviour the frontend relies on:

- `mood` pagination: return a fresh page of items per `page` value;
  returning an empty `items` array (or only duplicates) ends paging.
- Responses are cached in the browser's Cache Storage and reused
  offline, so cache-friendly, stable payloads work best.
- `search`, `radio` and `trending` also feed autoplay, which probes
  candidate tracks against the stream endpoint before queueing them.

## Audio endpoint (`stream`)

`GET <stream>?v=<track id>` must return the audio for that track.

- Respond with an `audio/*` (or `application/octet-stream`) content
  type. The player checks this when verifying autoplay candidates.
- Support HTTP `Range` requests: seeking needs them, and the autoplay
  probe sends `Range: bytes=0-0` and expects a successful response.
- Redirects to a signed CDN URL are fine; the browser follows them.

## Lyrics endpoint (`lyrics`, optional)

`GET <lyrics>?title=<title>&artist=<first artist>&duration=<seconds>`

```json
{
  "syncedLyrics": "[00:12.00] First line\n[00:16.50] Second line",
  "plainLyrics": "First line\nSecond line"
}
```

Either field may be omitted; return 404 (or `{}`) when you have no
lyrics for the song. Synced lines use the `[mm:ss.xx] text` format and
are highlighted as the song plays.

## Deployment notes

- Same-origin is simplest: serve `public/` and route your three
  endpoints alongside it, then no CORS configuration is needed.
- Cross-origin works too: send `Access-Control-Allow-Origin` for your
  frontend's origin on the JSON and lyrics endpoints. (Audio playback
  itself does not need CORS, but the autoplay probe reads the response
  status and content type, so the stream endpoint needs it as well if
  it is cross-origin.)
- Rate-limit and validate parameters on your server, and only proxy to
  upstreams you are allowed to use. The frontend sends plain GETs with
  the parameters above and nothing else.
