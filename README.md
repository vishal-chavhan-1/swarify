# Swarify

A small, dependency-free music player for the web: home feed, search,
moods, radio-style autoplay, a queue, synced lyrics, liked songs and
playlists that live on your device.

**This repository is the frontend only.** It contains no music API, no
streaming proxy and no third-party catalogue integration, and it calls
no external API out of the box. Search and playback switch on when you
point it at a backend you run yourself — the contract is documented in
[docs/API.md](docs/API.md), and it is small enough to implement in an
afternoon against a catalogue you have the rights to use.

![Swarify logo](public/logo.svg)

**Live:** [swarify.vishalchavhan.info](https://swarify.vishalchavhan.info)

## Features

- Home feed with quick picks and shelves, plus featured playlists
- Search with suggestions, filters for songs / albums / artists / playlists
- Moods and collections, paginated
- Player with queue, shuffle, repeat, Media Session controls and a
  now-playing view with synced lyrics
- Autoplay that lines up related songs (same singer / writer, radio,
  trending) and only queues tracks it has verified are playable
- Liked Songs, Recently Played and your own playlists, stored locally
  in `localStorage` + Cache Storage — no account, no tracking
- Import / export your library as XML
- Two accent themes, keyboard shortcuts (`Space`, `←`/`→`, `L`, `/`),
  reduced-motion friendly, works on mobile with a bottom nav
- Plain HTML, CSS and ES modules. No build step, no framework, no
  dependencies to install to run it

## Quick start

```sh
git clone https://github.com/vishal-chavhan-1/swarify.git
cd swarify
npm start          # serves public/ at http://localhost:8080
```

No Node? Any static server works, for example:

```sh
python3 -m http.server 8080 --directory public
```

Open the page and the UI loads with your (empty) library. Home, search
and playback will show a "couldn't load music" state until a backend is
configured — that is expected, see below.

## Connecting a backend

1. Implement the three endpoints in [docs/API.md](docs/API.md):
   a JSON endpoint (`op=home|discover|search|suggest|mood|browse|trending|radio`),
   an audio endpoint (`?v=<track id>`), and optionally a lyrics endpoint.
2. Point the app at them in `public/config/app-config.xml`:

   ```xml
   <api base="/api/music" stream="/api/stream" lyrics="/api/lyrics"/>
   ```

   Same-origin paths are simplest. Full URLs on another origin work too
   if your backend sends suitable CORS headers.
3. Replace the `example-collection-*` IDs in
   `public/config/app-config.xml` and `public/data/playlists.xml` with
   collection IDs your backend understands.

Keep every API key and secret on your server. Anything in `public/` is
served to every visitor, so nothing private belongs there.

## Deploying the frontend

`public/` is a static site; host it anywhere:

- **Cloudflare Workers (static assets):** a ready `wrangler.jsonc` is
  included (frontend only, no Worker code).

  ```sh
  npm install
  npx wrangler login   # first time only
  npm run deploy
  ```

- **GitHub Pages / Netlify / Vercel / any static host:** publish the
  `public/` directory. Routing is hash-based (`#/home`, `#/search`, …),
  so no rewrite rules are needed.

Your backend can live on the same origin (for example as `/api/*`
routes in front of the static files) or on its own domain.

## Project layout

```
public/
  index.html            app shell
  app.css               all styling
  js/
    app.js              views, routing, legal pages
    player.js           audio engine, queue, autoplay
    api.js              backend client (the only network-facing module)
    store.js            local library: likes, recents, playlists, settings
    recommend.js        autoplay ranking
    scrubber.js         seek bar
    xml.js              config / library XML parsing and export
    icons.js            inline SVG icons
  config/app-config.xml backend endpoints, moods, collections, themes
  data/                 featured playlists + first-visit library seed
docs/API.md             the backend contract
wrangler.jsonc          optional Cloudflare static-assets deploy
```


## Architecture

Plain HTML/CSS and ES modules, no framework and no build step — the whole app is readable in one sitting and deployable to any static host. `app.js` renders views, `player.js` owns the audio element and queue, `api.js` is the only network-facing module, `store.js` keeps the library on-device, and `recommend.js` ranks autoplay candidates as pure functions. Full notes, including the trade-offs of going framework-free, are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## How autoplay works

When the queue runs low, the player gathers candidates (radio, same singer, same writer, language+mood context, trending) and ranks them in `recommend.js` with fixed weights — language counts most (12), then singer (8) and mood (6) — so autoplay stays in the same language and vibe instead of drifting. Each batch blends about 70% similar songs with 30% trending, excludes anything queued or recently played, and only queues tracks verified playable by a one-byte range probe. The ranking rules are pinned down by unit tests:

```sh
npm test   # node:test, nothing to install
```

## Limitations

Swarify is a personal portfolio project. This repo contains no music, no catalogue integration and no API keys, and it does not host or distribute songs — playback needs a backend you run yourself (see [docs/API.md](docs/API.md)) serving content you have the rights to use. Autoplay quality depends on the metadata that backend returns.

## Configuration

Everything user-facing is in `public/config/app-config.xml`: backend
endpoints, cache names, library limits, themes, mood list and the
collections shown under Moods & Radio. Featured playlists on Home come
from `public/data/playlists.xml`.

## Privacy

Swarify has no accounts and no analytics. Likes, playlists, history and
settings never leave the device (export them as XML if you want a
backup). The only network requests are to the backend and image hosts
*you* configure, plus Google Fonts for the two typefaces.

## A note on content

Swarify is a player, not a catalogue: this repo ships no songs, lyrics
or artwork, and no way to fetch them. If you connect a backend, make
sure you have the rights or a licence for the music it serves.
Streamed by Swarify. All copyrights belong to the respective owners,
singers, writers, composers, and music labels.

## Contributing

Issues and pull requests are welcome — see
[CONTRIBUTING.md](CONTRIBUTING.md). Please don't contribute backend
code that scrapes or proxies a third-party music service; the frontend
and the documented contract are what live here.

## Licence

[MIT](LICENSE)
