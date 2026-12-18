// Device storage: every change is written to localStorage at once and mirrored
// to the Cache Storage API (JSON + XML snapshot) so it survives reloads/offline.
import { libraryToXml, xmlToLibrary, loadXml } from "./xml.js";

let cfg = { cache: { data: "swarify-data-cache-v1", media: "swarify-media-cache-v1", storagePrefix: "swarify:" }, limits: { recent: 50, searchHistory: 12 } };
const KEY = () => `${cfg.cache.storagePrefix}library`;
const JSON_URL = "/swarify-state/library.json";
const XML_URL = "/swarify-state/library.xml";
const hasCaches = () => typeof window !== "undefined" && "caches" in window;

const listeners = new Set();
export const state = {
  liked: [],
  recent: [],
  playlists: [],
  searchHistory: [],
  settings: { theme: "nightfall", volume: 0.8, autoplayRadio: true, showLyrics: true },
  updatedAt: 0,
};

/** Track shape saved everywhere (library, queue, XML). Missing fields are dropped. */
export const slim = (t) => {
  const art = t.artwork || t.thumbnail || "";
  const out = {
    id: t.id, title: t.title || "Unknown song", artists: t.singer || t.artists || "Unknown singer",
    singer: t.singer || t.artists || undefined, writer: t.writer, composer: t.composer,
    album: t.album, duration: t.duration, thumbnail: art, artwork: art || undefined,
    mood: t.mood, genre: t.genre, tags: t.tags, language: t.language, year: t.year, label: t.label, copyright: t.copyright,
    isTrending: t.isTrending ? true : undefined, kind: "song",
  };
  for (const k of Object.keys(out)) if (out[k] === undefined || out[k] === "" && k !== "thumbnail") delete out[k];
  return out;
};

export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit(reason) { listeners.forEach((fn) => fn(reason)); }

function snapshot() {
  const { liked, recent, playlists, searchHistory, settings, updatedAt } = state;
  return { liked, recent, playlists, searchHistory, settings, updatedAt };
}

async function writeCaches(snap) {
  if (!hasCaches()) return;
  try {
    const cache = await caches.open(cfg.cache.data);
    await Promise.all([
      cache.put(JSON_URL, new Response(JSON.stringify(snap), { headers: { "content-type": "application/json" } })),
      cache.put(XML_URL, new Response(libraryToXml(snap), { headers: { "content-type": "application/xml" } })),
    ]);
  } catch (e) { console.warn("cache write failed", e); }
}

function persist(reason) {
  state.updatedAt = Date.now();
  // Detach snapshots from live playlist arrays and serialize cache writes so
  // an older, slower write cannot overwrite a newer library copy.
  const snap = structuredClone(snapshot());
  try { localStorage.setItem(KEY(), JSON.stringify(snap)); } catch {}
  cacheWrite = cacheWrite.then(() => writeCaches(snap));
  emit(reason);
}
let cacheWrite = Promise.resolve();

const isObj = (x) => x && typeof x === "object" && !Array.isArray(x);
const okTrack = (t) => isObj(t) && typeof t.id === "string" && t.id.length <= 60;
function apply(data) {
  if (!isObj(data)) return;
  // Stored copies may be stale or corrupted: keep only well-formed entries.
  if (Array.isArray(data.liked)) state.liked = data.liked.filter(okTrack);
  if (Array.isArray(data.recent)) state.recent = data.recent.filter(okTrack);
  if (Array.isArray(data.playlists)) state.playlists = data.playlists.filter((p) => isObj(p) && typeof p.id === "string" && typeof p.name === "string").map((p) => ({ ...p, tracks: Array.isArray(p.tracks) ? p.tracks.filter(okTrack) : [] }));
  if (Array.isArray(data.searchHistory)) state.searchHistory = data.searchHistory.filter((q) => typeof q === "string").map((q) => q.slice(0, 200));
  if (isObj(data.settings)) state.settings = { ...state.settings, ...data.settings };
  state.updatedAt = data.updatedAt || 0;
}

export async function initStore(config) {
  if (config) cfg = config;
  let local = null;
  try { local = JSON.parse(localStorage.getItem(KEY()) || "null"); } catch {}
  let cached = null;
  if (hasCaches()) {
    try {
      const cache = await caches.open(cfg.cache.data);
      const res = await cache.match(JSON_URL);
      if (res) cached = await res.json();
    } catch {}
  }
  const best = [local, cached].filter(Boolean).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
  if (best) {
    apply(best);
    // keep both stores in sync with the newest copy
    if (best !== local) try { localStorage.setItem(KEY(), JSON.stringify(best)); } catch {}
    if (best !== cached) writeCaches(snapshot());
  } else {
    try {
      const seed = xmlToLibrary(await loadXml("data/library-seed.xml"));
      seed.playlists.forEach((p) => (p.created = Date.now()));
      apply(seed);
    } catch {}
    persist("init");
  }
}

/* ---------- liked ---------- */
export const isLiked = (id) => state.liked.some((t) => t.id === id);
export function toggleLike(track) {
  if (isLiked(track.id)) state.liked = state.liked.filter((t) => t.id !== track.id);
  else state.liked = [{ ...slim(track), likedAt: Date.now() }, ...state.liked];
  persist("liked");
  return isLiked(track.id);
}

/* ---------- recently played ---------- */
export function recordPlay(track) {
  state.recent = [{ ...slim(track), playedAt: Date.now() }, ...state.recent.filter((t) => t.id !== track.id)].slice(0, cfg.limits.recent || 50);
  persist("recent");
}
export function clearRecent() { state.recent = []; persist("recent"); }

/* ---------- playlists ---------- */
export function createPlaylist(name) {
  const p = { id: `pl-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name: name.trim() || "New playlist", created: Date.now(), tracks: [] };
  state.playlists = [p, ...state.playlists];
  persist("playlists");
  return p;
}
export const getPlaylist = (id) => state.playlists.find((p) => p.id === id);
export function renamePlaylist(id, name) {
  const p = getPlaylist(id); if (!p || !name.trim()) return;
  p.name = name.trim(); persist("playlists");
}
export function deletePlaylist(id) { state.playlists = state.playlists.filter((p) => p.id !== id); persist("playlists"); }
export function addToPlaylist(id, track) {
  const p = getPlaylist(id); if (!p) return false;
  if (p.tracks.some((t) => t.id === track.id)) return false;
  p.tracks.push(slim(track)); persist("playlists"); return true;
}
export function removeFromPlaylist(id, trackId) {
  const p = getPlaylist(id); if (!p) return;
  p.tracks = p.tracks.filter((t) => t.id !== trackId); persist("playlists");
}
/** Save a live collection (album / editorial playlist) as an own playlist. */
export function savePlaylistFrom(name, tracks) {
  const p = createPlaylist(name);
  p.tracks = tracks.filter((t) => t.kind === "song" || !t.kind).map(slim);
  persist("playlists");
  return p;
}
export function importLibrary(lib, mode = "merge") {
  if (mode === "replace") { state.liked = lib.liked; state.recent = lib.recent; state.playlists = lib.playlists; }
  else {
    const ids = new Set(state.liked.map((t) => t.id));
    state.liked = [...state.liked, ...lib.liked.filter((t) => !ids.has(t.id))];
    const pids = new Set(state.playlists.map((p) => p.id));
    state.playlists = [...state.playlists, ...lib.playlists.map((p) => (pids.has(p.id) ? { ...p, id: p.id + "-" + Date.now().toString(36) } : p))];
  }
  persist("import");
}

/* ---------- search history / settings ---------- */
export function pushSearch(q) {
  q = q.trim(); if (!q) return;
  state.searchHistory = [q, ...state.searchHistory.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, cfg.limits.searchHistory || 12);
  persist("search");
}
export function clearSearchHistory() { state.searchHistory = []; persist("search"); }
export function setSetting(key, value) { state.settings[key] = value; persist("settings"); }

export async function clearAllData() {
  try { localStorage.removeItem(KEY()); } catch {}
  if (hasCaches()) try { await caches.delete(cfg.cache.data); await caches.delete(cfg.cache.media); } catch {}
}

/** Cache usage summary for Settings. */
export async function cacheStats() {
  if (!hasCaches()) return { supported: false };
  let keys = [], est = null;
  try { keys = await (await caches.open(cfg.cache.media)).keys(); } catch {}
  try { if (navigator.storage?.estimate) est = await navigator.storage.estimate(); } catch {}
  return { supported: true, mediaEntries: keys.length, usage: est?.usage ?? null };
}

/** Network-first GET with Cache Storage fallback (offline browsing). */
export async function cachedFetchJson(url) {
  let cache = null;
  if (hasCaches()) try { cache = await caches.open(cfg.cache.media); } catch {}
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.clone().json();
    if (cache) cache.put(url, res).catch(() => {});
    return data;
  } catch (e) {
    try {
      const hit = cache && (await cache.match(url));
      if (hit) return await hit.json();
    } catch { /* corrupted cache entry: fall through to the original error */ }
    throw e;
  } finally { clearTimeout(timer); }
}
