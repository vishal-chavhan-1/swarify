// XML helpers: load/parse config and seed files, serialize library snapshots.
const parser = new DOMParser();
const serializer = new XMLSerializer();

export function parseXml(text) {
  if (typeof text !== "string" || text.length > 10_000_000) throw new Error("XML too large");
  // DOMParser never fetches external entities, but refuse DTDs outright.
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error("DTDs are not allowed");
  const doc = parser.parseFromString(text, "application/xml");
  if (doc.querySelector("parsererror")) throw new Error("Invalid XML");
  return doc;
}

export async function loadXml(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  let res;
  try { res = await fetch(url, { signal: ctrl.signal }); } finally { clearTimeout(timer); }
  if (!res.ok) throw new Error(`Could not load ${url}`);
  return parseXml(await res.text());
}

const attrs = (el) => Object.fromEntries([...el.attributes].map((a) => [a.name, a.value]));

export function readConfig(doc) {
  const root = doc.documentElement;
  const one = (sel) => attrs(root.querySelector(sel));
  return {
    api: one("api"),
    cache: one("cache"),
    limits: Object.fromEntries(Object.entries(one("limits")).map(([k, v]) => [k, Number(v)])),
    themes: [...root.querySelectorAll("theme")].map(attrs),
    defaultTheme: root.querySelector("themes").getAttribute("default"),
    moods: [...root.querySelectorAll("mood")].map(attrs),
    collections: [...root.querySelectorAll("collection")].map(attrs),
  };
}

export function readFeatured(doc) {
  return [...doc.querySelectorAll("playlist")].map(attrs);
}

function trackToEl(doc, t, extra = {}) {
  const el = doc.createElement("track");
  const data = { ...t, ...extra };
  for (const [k, v] of Object.entries(data)) if (v !== undefined && v !== null && v !== "") el.setAttribute(k, String(v));
  return el;
}

// Only these track attributes are read from XML (imports or cache); everything
// else is dropped and strings are length-capped so a crafted file stays harmless.
const TRACK_KEYS = ["id", "title", "artists", "singer", "writer", "composer", "album", "duration", "thumbnail", "artwork", "mood", "genre", "tags", "language", "year", "label", "copyright", "isTrending", "playedAt", "likedAt"];
const ID_RE = /^[A-Za-z0-9:_\-]{1,60}$/;
/** Keep only http(s) image URLs; anything else (javascript:, data:, etc.) becomes empty. */
export function safeImageUrl(u) {
  if (typeof u !== "string" || !u) return "";
  try { const url = new URL(u, location.href); return url.protocol === "https:" || url.protocol === "http:" ? url.href : ""; } catch { return ""; }
}
const clip = (v, n = 300) => String(v).replace(/[\u0000-\u001f]/g, " ").slice(0, n);

function elToTrack(el) {
  const raw = attrs(el);
  const t = {};
  for (const k of TRACK_KEYS) if (raw[k] != null && raw[k] !== "") t[k] = clip(raw[k], k === "copyright" ? 500 : 300);
  if (t.thumbnail) t.thumbnail = safeImageUrl(t.thumbnail);
  if (t.artwork) t.artwork = safeImageUrl(t.artwork);
  for (const k of ["duration", "playedAt", "likedAt", "year"]) if (k in t) { const n = Number(t[k]); if (Number.isFinite(n) && n >= 0) t[k] = n; else delete t[k]; }
  if ("isTrending" in t) t.isTrending = t.isTrending === "true";
  if (!t.thumbnail && t.artwork) t.thumbnail = t.artwork;
  if (!t.artists && t.singer) t.artists = t.singer;
  t.kind = "song";
  return t;
}

/** Library state -> XML string (used for export and the XML cache snapshot). */
export function libraryToXml(state) {
  const doc = document.implementation.createDocument(null, "library", null);
  const root = doc.documentElement;
  root.setAttribute("version", "1");
  root.setAttribute("exported", new Date().toISOString());
  const liked = doc.createElement("liked");
  state.liked.forEach((t) => liked.appendChild(trackToEl(doc, t)));
  const recent = doc.createElement("recent");
  state.recent.forEach((t) => recent.appendChild(trackToEl(doc, t)));
  const pls = doc.createElement("playlists");
  state.playlists.forEach((p) => {
    const pe = doc.createElement("playlist");
    pe.setAttribute("id", p.id);
    pe.setAttribute("name", p.name);
    pe.setAttribute("created", String(p.created || 0));
    p.tracks.forEach((t) => pe.appendChild(trackToEl(doc, t)));
    pls.appendChild(pe);
  });
  root.append(liked, recent, pls);
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + serializer.serializeToString(doc);
}

/** XML document -> library state (seed file or user import). */
export function xmlToLibrary(doc) {
  const root = doc.documentElement;
  if (root.nodeName !== "library") throw new Error("Not a Swarify library file");
  const tracks = (sel, max) => [...root.querySelectorAll(sel)].slice(0, max).map(elToTrack).filter((t) => t.id && ID_RE.test(t.id));
  return {
    liked: tracks("liked > track", 5000),
    recent: tracks("recent > track", 50),
    playlists: [...root.querySelectorAll("playlists > playlist")].slice(0, 500).map((p) => {
      const id = p.getAttribute("id") || "";
      return {
        id: /^[A-Za-z0-9_\-]{1,60}$/.test(id) ? id : `pl-${Math.random().toString(36).slice(2, 9)}`,
        name: clip(p.getAttribute("name") || "Untitled", 100),
        created: Number(p.getAttribute("created")) || Date.now(),
        tracks: [...p.querySelectorAll("track")].slice(0, 5000).map(elToTrack).filter((t) => t.id && ID_RE.test(t.id)),
      };
    }),
  };
}

/** One playlist -> standalone XML (shares the library format). */
export function playlistToXml(p) {
  return libraryToXml({ liked: [], recent: [], playlists: [p] });
}
