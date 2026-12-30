# Swarify architecture

Swarify is a dependency-free frontend: plain HTML, one stylesheet and ES modules under `public/js/`. There is no build step and no framework. That is a deliberate choice for a personal project — the whole app can be read in one sitting, hosted on any static host, and debugged with browser devtools alone. The trade-off is that views are template strings re-rendered by hand (`app.js`) instead of a component tree, so the code has to be careful about re-rendering during interactions such as scrubbing (see below).

## Modules

| File | Responsibility |
| --- | --- |
| `js/app.js` | Hash router, views (home/search/moods/library/settings), track menus, player bar, Now Playing, lyrics and queue panels. Rendering only — it asks `player.js` to play and `store.js` to persist. |
| `js/player.js` | The audio engine: one `<audio>` element, the queue, shuffle/repeat, Media Session handlers, and the autoplay fill loop. |
| `js/recommend.js` | Autoplay ranking. Pure functions, no DOM and no network, so the rules are unit-tested in `test/recommend.test.js`. |
| `js/api.js` | The only network-facing module. Wraps the backend contract in `docs/API.md`, probes whether a track is actually playable, and fetches lyrics. |
| `js/store.js` | Device library: likes, recents, playlists, search history, settings. Written to `localStorage` immediately and mirrored to Cache Storage as JSON + XML snapshots. |
| `js/xml.js` | Parses `config/app-config.xml`, the featured-playlist data, and library import/export XML. |
| `js/scrubber.js` | Seek-bar drag handling, shared by the mini-player and Now Playing. |
| `js/icons.js` | Inline SVG icon set (no icon font, no external requests). |

Data flows one way: `app.js` renders from `store.js` state and `player.js` events; user actions call into `player.js`/`store.js`, which emit change events that `app.js` listens to. `api.js` is the only module that knows endpoint URLs, and they come from `public/config/app-config.xml`, never from code.

## How autoplay works

When the queue runs low (2 or fewer upcoming songs, checked on track change and in the last 20 seconds of a song), `player.js` refills it:

1. **Candidate generation** — five parallel lookups against the configured backend: radio/related songs for the current track, search by singer, search by writer, a context search (language + mood/genre), and trending. Any lookup may fail; the others still count.
2. **Ranking** (`recommend.js`) — each candidate is scored against the current song with fixed weights: language 12, singer 8, mood 6, genre 5, tags 4, writer/composer/album/related 3, title/era 2. Language outweighs singer on purpose: the same singer records in several languages, and drifting language is the fastest way for autoplay to feel wrong. A small session term (15% of the best score against the last 5 played songs) keeps a run of songs coherent instead of only matching the latest one.
3. **Same-language filter** — if any same-language candidates exist, other languages are dropped entirely rather than merely scored lower. A devotional seed therefore stays devotional-language even when a romantic track by the same singer scores well.
4. **70/30 blend** — each batch of 10 is roughly 7 similar songs and 3 trending songs that share at least one trait with the seed, interleaved so trending picks are spread out instead of bunched.
5. **Deduping** — the seed, everything already in the queue, the last 25 recently played, and duplicate titles (bracketed suffixes like "(Remix)" stripped) are excluded.
6. **Playability probe** — before a song enters the queue, `api.js` requests a single byte (`Range: bytes=0-0`) and checks the response is audio. Probes run 3 at a time so validation does not flood the backend, results are cached (3 minutes for playable, 30 seconds for failures, so a transient error does not ban a song), and the batch is re-ranked after unplayable songs are removed, at most 3 rounds / 30 probes per fill.

Race handling: every track load and every queue fill carries a sequence number (`loadSeq` / `fillSeq` in `player.js`). If the user skips or picks a new song while a fill is in flight, the stale fill sees its sequence is no longer current and discards its results instead of appending songs for a seed that is no longer playing. Failed fills retry with backoff (2s, 4s, 6s, then stop) rather than hammering the backend.

## Design decisions and trade-offs

- **No framework, no build step.** Deploying is copying `public/`. The cost is manual rendering in `app.js`; the scrubber exists as its own module precisely because re-rendering the player bar mid-drag would lose the pointer capture, so renders are suppressed while scrubbing.
- **Library on-device only.** No accounts, no server database, no tracking. Likes/playlists live in `localStorage` + Cache Storage and can be exported as XML. The cost: no sync between devices.
- **Frontend/backend split.** This repo ships no catalogue, API keys or streaming proxy. It talks to a backend the operator runs, over the small contract in `docs/API.md`. Out of the box it calls no external API at all.
- **Hash routing** (`#/home`, `#/search/...`). Works on any static host with no rewrite rules; URLs are less pretty than history routing, which does not matter for a player.

## Limitations

- Personal portfolio project, not a commercial service. It does not host music; playback depends entirely on a backend the operator configures with content they have the rights to serve.
- Autoplay quality depends on metadata quality (singer/writer/language/mood) returned by the backend; with sparse metadata it falls back to radio + trending.
- Only the ranking module is unit-tested. Player/store behaviour is verified manually in the browser, which is the weakest part of the current setup and the first thing to improve.
