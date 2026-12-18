# Contributing to Swarify

Thanks for helping out. Swarify is intentionally small: plain HTML, CSS
and ES modules, no build step and no dependencies. Please keep it that
way.

## Running it locally

```sh
npm start        # http://localhost:8080, serves public/
```

The UI runs without a backend; search and playback stay off until you
configure one in `public/config/app-config.xml` (see
[docs/API.md](docs/API.md)). For UI work, a tiny mock server returning
the documented JSON shapes is enough.

## Ground rules

- **Frontend only.** This repo does not include, and does not accept,
  backend code that scrapes, proxies or otherwise accesses a
  third-party music service. Improvements to `docs/API.md` (the
  contract) are welcome; implementations belong in your own project.
- **No secrets.** Never commit API keys, tokens or `.env` files.
  Anything under `public/` is served to visitors.
- **No new dependencies or build tooling** without discussing it in an
  issue first.
- Match the existing style: small modules, no framework, comments that
  explain *why*, and accessible markup (labels, focus states, keyboard
  support) for anything interactive.
- Test in a browser before opening a PR: home, search, a mood page,
  library, playback/queue if you touched the player, and a narrow
  mobile viewport.

## Pull requests

- One change per PR, with a short description of what and why.
- Screenshots or a short clip for visual changes help a lot.
- By contributing, you agree your contribution is licensed under the
  [MIT licence](LICENSE).
