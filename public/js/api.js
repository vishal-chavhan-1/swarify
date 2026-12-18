// Swarify frontend API client.
//
// This repository ships the UI only. There is no music, streaming or
// lyrics backend in here, and no third-party API is called.
//
// To make the app play music, run your own backend (see docs/API.md for
// the contract this client expects) and point the app at it in
// public/config/app-config.xml:
//
//   <api base="/api/music" stream="/api/stream" lyrics="/api/lyrics"/>
//
// `base` and `stream` may also be full URLs on another origin, if your
// backend sends the CORS headers your deployment needs. Keep any API
// keys on your server: anything put in this file or in app-config.xml
// is visible to every visitor.
import { cachedFetchJson } from "./store.js";

let base = "";
let streamBase = "";
let lyricsBase = "";

export function configureApi(api) {
  if (typeof api?.base === "string") base = api.base.trim();
  if (typeof api?.stream === "string") streamBase = api.stream.trim();
  if (typeof api?.lyrics === "string") lyricsBase = api.lyrics.trim();
}

export const isBackendConfigured = () => Boolean(base && streamBase);

function requireBackend() {
  if (!base) {
    throw new Error(
      "No backend configured. Set <api base=\"...\" stream=\"...\"/> in " +
        "public/config/app-config.xml — see docs/API.md.",
    );
  }
}

const q = (params) => `${base}?${new URLSearchParams(params)}`;
const get = (params) => {
  requireBackend();
  return cachedFetchJson(q(params));
};

export const api = {
  home: () => get({ op: "home" }),
  discover: () => get({ op: "discover" }),
  search: (query, filter = "songs", page = 1) =>
    get({ op: "search", q: query, filter, page }),
  suggest: (query) =>
    base
      ? withTimeout(q({ op: "suggest", q: query }))
          .then((r) => (r.ok ? r.json() : []))
          .catch(() => [])
      : Promise.resolve([]),
  mood: (id, page = 1) => get({ op: "mood", id, page }),
  browse: (id) => get({ op: "browse", id }),
  trending: () => get({ op: "trending" }),
  radio: (id) => get({ op: "radio", id }),
};

export const streamUrl = (id) =>
  streamBase ? `${streamBase}?v=${encodeURIComponent(id)}` : "";

// Probe a single byte, not a complete song. Only successful audio
// responses qualify for the autoplay queue; temporary failures can be
// retried later.
const streamChecks = new Map();
export async function playableTrack(track) {
  if (!streamBase) return false;
  const hit = streamChecks.get(track.id);
  if (hit && Date.now() - hit.at < (hit.ok ? 180000 : 30000)) return hit.ok;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const response = await fetch(streamUrl(track.id), {
      headers: { Range: "bytes=0-0" },
      signal: ctrl.signal,
    });
    const type = response.headers.get("content-type") || "";
    const ok =
      response.ok && /^(audio|video)\/|^application\/octet-stream/i.test(type);
    await response.body?.cancel();
    if (streamChecks.size > 300) streamChecks.clear();
    streamChecks.set(track.id, { ok, at: Date.now() });
    return ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

const withTimeout = (url, ms = 8000) => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  return fetch(url, { signal: ctrl.signal }).finally(() => clearTimeout(timer));
};

/**
 * Optional lyrics. Returns null when no lyrics endpoint is configured.
 * Your endpoint receives ?title=&artist=&duration= and should answer
 * JSON: { "syncedLyrics": "[00:12.00] ...", "plainLyrics": "..." }
 * Either field may be omitted.
 */
export async function fetchLyrics(track) {
  if (!lyricsBase) return null;
  const params = new URLSearchParams({
    title: track.title,
    artist: (track.artists || "").split(",")[0],
  });
  if (track.duration) params.set("duration", String(track.duration));
  const res = await withTimeout(`${lyricsBase}?${params}`);
  if (!res.ok) return null;
  return res.json();
}
