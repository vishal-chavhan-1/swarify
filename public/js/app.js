// Swarify app: hash router, views, track menus, player bar, lyrics, settings.
import { loadXml, readConfig, readFeatured, libraryToXml, xmlToLibrary, parseXml, playlistToXml, safeImageUrl } from "./xml.js";
import * as S from "./store.js";
import { api, configureApi, fetchLyrics } from "./api.js";
import * as P from "./player.js";
import { icon } from "./icons.js";
import { createScrubber } from "./scrubber.js";

const $ = (s, r = document) => r.querySelector(s);
const view = $("#page");
const scroller = $("#view");
const CREDIT = "Streamed by Swarify";
const DISCLAIMER = "Streamed by Swarify. All copyrights belong to the respective owners, singers, writers, composers, and music labels.";
const viaBadge = () => `<span class="via-badge">${CREDIT}</span>`;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmt = (sec) => { if (!sec || !isFinite(sec)) return "0:00"; sec = Math.floor(sec); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`; };
const ago = (ts) => { const m = Math.round((Date.now() - ts) / 60000); if (m < 1) return "just now"; if (m < 60) return `${m} min ago`; const h = Math.round(m / 60); if (h < 24) return `${h} h ago`; return `${Math.round(h / 24)} d ago`; };

let config, featured = [];
const reg = new Map(); // track/collection registry for event delegation
const lists = new Map(); // list id -> tracks (play from position)
let listSeq = 0;
const remember = (t) => { reg.set(t.id, t); return t.id; };
const registerList = (tracks) => { const id = `l${++listSeq}`; lists.set(id, tracks); tracks.forEach(remember); return id; };

/* ---------------- toasts & dialogs ---------------- */
function toast(msg) {
  const el = document.createElement("div");
  el.className = "toast"; el.textContent = msg;
  $("#toasts").appendChild(el);
  setTimeout(() => el.remove(), 2400);
}
const dialog = $("#dialog");
function promptName(title, initial = "", cta = "Create") {
  return new Promise((resolve) => {
    dialog.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2>
      <label class="sr" for="dlg-name" style="display:none">Name</label>
      <input id="dlg-name" type="text" maxlength="80" value="${esc(initial)}" placeholder="Playlist name" aria-label="Playlist name" required />
      <div class="row"><button class="btn" value="cancel" type="submit" formnovalidate>Cancel</button><button class="btn primary" value="ok" type="submit">${esc(cta)}</button></div></form>`;
    dialog.onclose = () => resolve(dialog.returnValue === "ok" ? $("#dlg-name", dialog).value.trim() : null);
    dialog.showModal();
    $("#dlg-name", dialog).select();
  });
}
function confirmBox(title, text, cta = "Delete") {
  return new Promise((resolve) => {
    dialog.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2><p class="sub">${esc(text)}</p>
      <div class="row"><button class="btn" value="cancel">Cancel</button><button class="btn primary" value="ok">${esc(cta)}</button></div></form>`;
    dialog.onclose = () => resolve(dialog.returnValue === "ok");
    dialog.showModal();
  });
}
function pickPlaylist(track) {
  dialog.innerHTML = `<h2>Add to playlist</h2><p class="sub clip" style="margin:-8px 0 12px">${esc(track.title)}</p>
    <div class="picker">
      <button data-pick="__new"><span>${icon("plus",16)} New playlist</span></button>
      ${S.state.playlists.map((p) => `<button data-pick="${esc(p.id)}"><span class="clip">${esc(p.name)}</span><small>${p.tracks.some((t) => t.id === track.id) ? "Added" : `${p.tracks.length} songs`}</small></button>`).join("")}
    </div><div class="row"><button class="btn" data-pick="__close">Close</button></div>`;
  dialog.onclose = null;
  dialog.onclick = async (e) => {
    const b = e.target.closest("[data-pick]");
    if (e.target === dialog) return dialog.close();
    if (!b) return;
    const id = b.dataset.pick;
    // Finish the picker's close event before installing the naming dialog's
    // handler; otherwise the old event cancels the new playlist immediately.
    await new Promise((resolve) => {
      dialog.addEventListener("close", resolve, { once: true });
      dialog.close();
    });
    if (id === "__close") return;
    if (id === "__new") {
      const name = await promptName("New playlist");
      if (!name) return;
      const p = S.createPlaylist(name);
      S.addToPlaylist(p.id, track);
      return toast(`Added to ${p.name}`);
    }
    const p = S.getPlaylist(id);
    toast(S.addToPlaylist(id, track) ? `Added to ${p.name}` : `Already in ${p.name}`);
  };
  dialog.showModal();
}

/* ---------------- context menu ---------------- */
const menu = $("#menu");
function openMenu(anchor, items) {
  menu.innerHTML = items.map((it, i) => it === "-" ? "<hr>" : it.title ? `<div class="menu-title clip">${esc(it.title)}</div>` : `<button role="menuitem" data-mi="${i}">${it.label}</button>`).join("");
  menu.hidden = false;
  const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: anchor.x, top: anchor.y, bottom: anchor.y, right: anchor.x };
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  let left = Math.min(r.right - mw, window.innerWidth - mw - 8); if (left < 8) left = 8;
  let top = r.bottom + 6; if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 6);
  menu.style.left = `${left}px`; menu.style.top = `${top}px`;
  menu.onclick = (e) => { const b = e.target.closest("[data-mi]"); if (!b) return; closeMenu(); items[+b.dataset.mi].run(); };
  menu.querySelector("button")?.focus();
}
function closeMenu() { menu.hidden = true; }
document.addEventListener("pointerdown", (e) => { if (!menu.hidden && !menu.contains(e.target) && !e.target.closest("[data-action=more]")) closeMenu(); });

function trackMenu(anchor, track, ctx = {}) {
  const liked = S.isLiked(track.id);
  const items = [
    { title: `${track.title} · ${track.artists}` },
    { label: `${icon("play",16)}Play now`, run: () => P.playTrack(track) },
    { label: `${icon("playNext",16)}Play next`, run: () => { P.playNext(track); toast("Playing next"); } },
    { label: `${icon("queue",16)}Add to queue`, run: () => { P.addToQueue(track); toast("Added to queue"); } },
    "-",
    { label: liked ? `${icon("heartFill",16)}Remove from Liked Songs` : `${icon("heart",16)}Save to Liked Songs`, run: () => toast(S.toggleLike(track) ? "Added to Liked Songs" : "Removed from Liked Songs") },
    { label: `${icon("plus",16)}Add to playlist…`, run: () => pickPlaylist(track) },
    { label: `${icon("info",16)}Song details &amp; credits`, run: () => showDetails(track) },
  ];
  if (ctx.playlistId) items.push({ label: `${icon("minus",16)}Remove from this playlist`, run: () => { S.removeFromPlaylist(ctx.playlistId, track.id); toast("Removed from playlist"); } });
  items.push("-", { label: `${icon("radio",16)}Start radio`, run: () => startRadio(track) });
  openMenu(anchor, items);
}
async function startRadio(track) {
  toast(`Starting radio from ${track.title}`);
  P.setAutoplay(true);
  P.playTrack(track);
}

/* ---------------- render helpers ---------------- */
const img = (src, alt = "", cls = "") => (src = safeImageUrl(src)) ? `<img src="${esc(src)}" alt="${esc(alt)}" loading="lazy" class="${cls}" referrerpolicy="no-referrer" />` : `<div class="ph ${cls}">${icon("note")}</div>`;
const singerOf = (t) => t.singer || t.artists || "Unknown singer";
const subLine = (t) => `${esc(singerOf(t))}${t.writer ? ` <span class="credit">· Writer: ${esc(t.writer)}</span>` : ""}`;
const cap = (s) => (s ? String(s).charAt(0).toUpperCase() + String(s).slice(1) : "");
const likeBtn = (t) => `<button class="icon-btn ${S.isLiked(t.id) ? "on" : ""}" data-action="like" data-id="${esc(t.id)}" aria-label="${S.isLiked(t.id) ? "Unlike" : "Like"}" aria-pressed="${S.isLiked(t.id)}" title="Like">${S.isLiked(t.id) ? icon("heartFill") : icon("heart")}</button>`;

function trackRows(tracks, opts = {}) {
  if (!tracks.length) return "";
  const lid = registerList(tracks);
  const cur = P.player.current?.id;
  return `<div class="tracks" data-list="${lid}" ${opts.single ? "data-single" : ""} ${opts.playlistId ? `data-playlist="${esc(opts.playlistId)}"` : ""}>${tracks.map((t, i) => `
    <div class="track ${t.id === cur ? "playing" : ""}" data-action="play-row" data-i="${i}" data-id="${esc(t.id)}" role="button" tabindex="0" aria-label="Play ${esc(t.title)}">
      <span class="n">${t.id === cur ? icon("note",16) : i + 1}</span>
      ${img(t.thumbnail)}
      <div style="min-width:0"><div class="t-title clip">${esc(t.title)}</div><div class="t-sub clip">${subLine(t)}${t.isTrending ? ` <span class="tag">Trending</span>` : ""}${opts.showTime && t.playedAt ? ` · ${ago(t.playedAt)}` : ""}</div></div>
      <div class="t-album clip">${esc(t.album || "")}</div>
      <div class="t-actions">${likeBtn(t)}<button class="icon-btn" data-action="add-to-playlist" data-id="${esc(t.id)}" aria-label="Add to playlist" title="Add to playlist">${icon("plus")}</button></div>
      <span class="t-dur">${t.duration ? fmt(t.duration) : ""}</span>
      <button class="icon-btn" data-action="more" data-id="${esc(t.id)}" aria-label="More options for ${esc(t.title)}" title="More">${icon("more")}</button>
    </div>`).join("")}</div>`;
}

function card(item, listId, i) {
  remember(item);
  const isSong = !item.kind || item.kind === "song";
  const round = item.kind === "artist";
  const href = isSong ? "" : `href="#/collection/${encodeURIComponent(item.browseId)}"`;
  return `<${isSong ? "div" : "a"} class="card ${round ? "round" : ""}" ${href} ${isSong ? `data-action="play-row" data-i="${i}" data-id="${esc(item.id)}" role="button" tabindex="0" aria-label="Play ${esc(item.title)}"` : ""}>
    <div class="art">${img(item.thumbnail, item.title)}${isSong ? `<span class="play-fab" aria-hidden="true">${icon("play",18)}</span>` : ""}</div>
    <h3 class="clip">${esc(item.title)}</h3><p class="clip">${esc(round ? "Artist" : isSong ? singerOf(item) : item.artists)}</p>${isSong && item.writer ? `<p class="clip credit">Writer: ${esc(item.writer)}</p>` : ""}
  </${isSong ? "div" : "a"}>`;
}
function rail(title, items, more = "") {
  if (!items?.length) return "";
  const lid = registerList(items);
  return `<section><div class="section-head"><h2>${esc(title)}</h2>${more}</div><div class="rail" data-list="${lid}">${items.map((it, i) => card(it, lid, i)).join("")}</div></section>`;
}
const skeletonRail = () => `<section><div class="skeleton" style="height:22px;width:200px;margin-bottom:14px"></div><div class="rail">${Array.from({ length: 6 }, () => `<div><div class="skeleton" style="aspect-ratio:1"></div><div class="skeleton" style="height:12px;margin-top:10px;width:70%"></div></div>`).join("")}</div></section>`;
const skeletonRows = (n = 8) => `<div class="tracks">${Array.from({ length: n }, () => `<div class="skeleton" style="height:52px;margin:4px 0"></div>`).join("")}</div>`;
const errorBox = (msg, retry = true) => `<div class="error-box"><h3>Couldn't load music</h3><p class="sub">${esc(msg)}</p>${retry ? `<button class="btn" data-action="retry" style="margin-top:12px">Try again</button>` : ""}</div>`;
const empty = (name, title, text, cta = "") => `<div class="empty"><b>${icon(name, 32)}</b><h3>${esc(title)}</h3><p>${esc(text)}</p>${cta}</div>`;
function mosaic(p) {
  const arts = p.tracks.map((t) => t.thumbnail).filter(Boolean).slice(0, 4);
  if (arts.length >= 4) return `<div class="mosaic">${arts.map((a) => img(a)).join("")}</div>`;
  if (arts.length) return `<div class="mosaic one">${img(arts[0])}</div>`;
  return `<div class="mosaic one"><div class="ph" style="width:100%;height:100%">${esc(p.name.charAt(0).toUpperCase())}</div></div>`;
}

/* ---------------- views ---------------- */
let renderToken = 0;
const isCurrent = (tok) => tok === renderToken;

function timeOfDay() {
  const h = new Date().getHours();
  if (h < 5) return { id: "chill", greeting: "Still up?" };
  if (h < 12) return { id: "focus", greeting: "Good morning" };
  if (h < 17) return { id: "workout", greeting: "Good afternoon" };
  if (h < 21) return { id: "romance", greeting: "Good evening" };
  return { id: "chill", greeting: "Good night" };
}

async function viewHome(tok) {
  const tod = timeOfDay();
  const recent = S.state.recent.slice(0, 12);
  const top = () => `
    <header class="page-head"><div><div class="eyebrow">Swarify</div><h1>${tod.greeting}</h1><p class="sub">Recent plays, quick picks and featured playlists.</p></div></header>
    <section><div class="chips">${config.moods.map((m) => `<a class="chip" href="#/mood/${m.id}">${esc(m.label)}</a>`).join("")}</div></section>
    ${recent.length ? rail("Recently played", recent, `<a href="#/library/recent">Show all</a>`) : ""}
    <section><div class="section-head"><h2>Featured playlists</h2><a href="#/moods">Browse all</a></div>
      <div class="grid">${featured.map((f) => `<a class="pl-card" href="#/collection/${encodeURIComponent(f.browseId)}"><div class="mosaic one"><div class="ph" style="width:100%;height:100%;font-size:34px">${esc(f.name.charAt(0).toUpperCase())}</div></div><h3 class="clip">${esc(f.name)}</h3><p class="clip2">${esc(f.description)}</p></a>`).join("")}</div></section>`;
  view.innerHTML = top() + skeletonRail() + skeletonRail();
  try {
    const home = await api.home();
    if (!isCurrent(tok)) return;
    const qp = (home.quickPicks || []).slice(0, 8);
    const qlid = registerList(home.quickPicks || []);
    view.innerHTML = top() +
      (qp.length ? `<section><div class="section-head"><h2>Quick picks</h2><button class="btn" data-action="play-list" data-list="${qlid}">${icon("play",16)}Play all</button></div>
        <div class="quick" data-list="${qlid}">${qp.map((t, i) => `<div class="quick-item" data-action="play-row" data-i="${i}" data-id="${esc(t.id)}" role="button" tabindex="0">${img(t.thumbnail)}<div style="min-width:0"><div class="t-title clip">${esc(t.title)}</div><div class="t-sub clip">${subLine(t)}</div></div>${likeBtn(t)}</div>`).join("")}</div></section>` : "") +
      (home.shelves || []).map((s) => rail(s.title, s.items)).join("") +
      (!qp.length && !(home.shelves || []).length ? empty("moods", "The feed is quiet right now", "Try searching for a song or artist.", `<a class="btn primary" href="#/search">Search</a>`) : "");
  } catch (e) {
    if (!isCurrent(tok)) return;
    view.innerHTML = top() + errorBox("Check your connection. Your library still works offline.");
  }
}

let searchState = { q: "", filter: "songs" };
async function viewSearch(tok, params) {
  const q = decodeURIComponent(params[0] || "");
  const filter = params[1] || "songs";
  searchState = { q, filter };
  const filters = [["songs", "Songs"], ["albums", "Albums"], ["artists", "Artists"], ["playlists", "Playlists"]];
  view.innerHTML = `<header class="page-head"><div style="flex:1"><h1>Search</h1>
    <div class="search-box" style="margin-top:16px"><input id="search-input" type="search" placeholder="Songs, artists, albums" aria-label="Search music" value="${esc(q)}" autocomplete="off" /><div id="suggest" class="suggest" hidden></div></div></div></header>
    ${q ? `<div class="tabs">${filters.map(([id, l]) => `<a class="chip ${id === filter ? "active" : ""}" href="#/search/${encodeURIComponent(q)}/${id}">${l}</a>`).join("")}</div>` : ""}
    <div id="search-results"></div>`;
  wireSearch();
  const out = $("#search-results");
  if (!q) {
    out.innerHTML = (S.state.searchHistory.length ? `<section><div class="section-head"><h2>Recent searches</h2><a href="#" data-action="clear-history">Clear</a></div><div class="chips">${S.state.searchHistory.map((h) => `<a class="chip" href="#/search/${encodeURIComponent(h)}">${esc(h)}</a>`).join("")}</div></section>` : "") + skeletonRail() + skeletonRail();
    try {
      const d = await api.discover();
      if (!isCurrent(tok)) return;
      out.innerHTML = (S.state.searchHistory.length ? out.querySelector("section").outerHTML : "") +
        (d.trendingQueries?.length ? `<section><div class="section-head"><h2>Trending searches</h2></div><div class="chips">${d.trendingQueries.map((t) => `<a class="chip" href="#/search/${encodeURIComponent(t)}">${esc(t)}</a>`).join("")}</div></section>` : "") +
        rail("Trending now", d.trending) + rail("Popular artists", d.artists) + rail("Top albums", d.albums) + rail("New releases", d.newReleases);
    } catch { if (isCurrent(tok)) out.innerHTML += errorBox("Discover is unavailable right now. You can still search."); }
    return;
  }
  out.innerHTML = filter === "songs" ? skeletonRows() : skeletonRail();
  try {
    const res = await api.search(q, filter);
    if (!isCurrent(tok)) return;
    if (!res.length) { out.innerHTML = empty("search", `No results for “${q}”`, "Check the spelling or try another filter."); return; }
    out.innerHTML = filter === "songs" ? `<section><div class="section-head"><h2>Songs</h2><button class="btn primary" data-action="play-list" data-list="${registerList(res)}">${icon("play",16)}Play all</button></div><p class="sub" style="margin:-6px 0 10px">Play any song and similar songs will follow it.</p>${trackRows(res, { single: true })}</section>`
      : `<div class="grid" data-list="${registerList(res)}">${res.map((r, i) => card(r, null, i)).join("")}</div>`;
  } catch { if (isCurrent(tok)) out.innerHTML = errorBox("Search failed. Please try again."); }
}
function wireSearch() {
  const input = $("#search-input"), box = $("#suggest");
  if (!input) return;
  if (!searchState.q) input.focus();
  let timer, hl = -1;
  const submit = (val) => { val = val.trim(); if (!val) return; S.pushSearch(val); box.hidden = true; location.hash = `#/search/${encodeURIComponent(val)}/${searchState.filter}`; };
  input.addEventListener("input", () => {
    clearTimeout(timer);
    const v = input.value.trim();
    if (!v) { box.hidden = true; return; }
    timer = setTimeout(async () => {
      const list = await api.suggest(v);
      if (input.value.trim() !== v || !list.length) { box.hidden = true; return; }
      hl = -1;
      box.innerHTML = list.slice(0, 7).map((s) => `<button type="button" data-s="${esc(s)}">${icon("search",16)}${esc(s)}</button>`).join("");
      box.hidden = false;
    }, 220);
  });
  input.addEventListener("keydown", (e) => {
    const btns = [...box.querySelectorAll("button")];
    if (e.key === "ArrowDown" && !box.hidden) { e.preventDefault(); hl = (hl + 1) % btns.length; }
    else if (e.key === "ArrowUp" && !box.hidden) { e.preventDefault(); hl = (hl - 1 + btns.length) % btns.length; }
    else if (e.key === "Enter") { e.preventDefault(); submit(hl >= 0 && btns[hl] ? btns[hl].dataset.s : input.value); return; }
    else if (e.key === "Escape") { box.hidden = true; return; }
    else return;
    btns.forEach((b, i) => b.classList.toggle("hl", i === hl));
  });
  box.addEventListener("click", (e) => { const b = e.target.closest("[data-s]"); if (b) submit(b.dataset.s); });
  input.addEventListener("blur", () => setTimeout(() => (box.hidden = true), 150));
}

function viewMoods() {
  const likedSeed = S.state.liked[0];
  view.innerHTML = `<header class="page-head"><div><div class="eyebrow">Browse</div><h1>Moods &amp; Radio</h1><p class="sub">Moods, collections and radio stations based on songs you play.</p></div></header>
    <section><div class="section-head"><h2>Moods</h2></div><div class="moods">${config.moods.map((m) => `<a class="mood" href="#/mood/${m.id}"><b>${esc(m.label.charAt(0))}</b><span>${esc(m.label)}</span></a>`).join("")}</div></section>
    <section><div class="section-head"><h2>Radio</h2></div><div class="settings" style="max-width:none">
      <div class="setting"><div><h3>Radio from your Liked Songs</h3><p>${likedSeed ? `Starts with “${esc(likedSeed.title)}” and keeps going with related songs.` : "Like a few songs to start a radio from them."}</p></div>${likedSeed ? `<button class="btn primary" data-action="radio" data-id="${esc(remember(likedSeed))}">${icon("radio",16)}Start</button>` : `<a class="btn" href="#/search">Find songs</a>`}</div>
      ${P.player.current ? `<div class="setting"><div><h3>Radio from what's playing</h3><p>${esc(P.player.current.title)} · ${esc(P.player.current.artists)}</p></div><button class="btn" data-action="radio" data-id="${esc(remember(P.player.current))}">${icon("radio",16)}Start</button></div>` : ""}
    </div></section>
    <section><div class="section-head"><h2>Collections</h2></div><div class="grid">${config.collections.map((c) => `<a class="pl-card" href="#/collection/${encodeURIComponent(c.browseId)}"><div class="mosaic one"><div class="ph" style="width:100%;height:100%;font-size:34px">${esc(c.title.charAt(0).toUpperCase())}</div></div><h3 class="clip">${esc(c.title)}</h3><p>Playlist</p></a>`).join("")}</div></section>`;
}

async function viewMood(tok, [id]) {
  const mood = config.moods.find((m) => m.id === id);
  if (!mood) return viewNotFound();
  let page = 1, items = [];
  const head = (title, desc) => `<header class="hero"><div class="ph" style="width:200px;height:200px;border-radius:12px;font-size:80px">${esc(mood.label.charAt(0))}</div><div><div class="eyebrow">Mood</div><h1>${esc(title)}</h1><p class="sub">${esc(desc || "")}</p><div class="actions"><button class="btn primary" data-action="play-list" data-list="__mood">${icon("play",16)}Play</button><button class="btn" data-action="save-collection" data-list="__mood" data-name="${esc(title)}">${icon("plus",16)}Save as playlist</button></div></div></header>`;
  view.innerHTML = head(mood.label, "") + skeletonRows();
  try {
    const d = await api.mood(id, 1);
    if (!isCurrent(tok)) return;
    items = d.items || [];
    const render = () => {
      const lid = registerList(items);
      view.innerHTML = head(d.title || mood.label, d.description).replaceAll("__mood", lid) + (items.length ? trackRows(items) + `<div style="text-align:center"><button class="btn" id="more-btn">Load more</button></div>` : empty("moods", "Nothing here yet", "Try another mood."));
      $("#more-btn")?.addEventListener("click", async (e) => {
        e.target.textContent = "Loading…"; e.target.disabled = true;
        try { const n = await api.mood(id, ++page); if (!isCurrent(tok)) return; const ids = new Set(items.map((t) => t.id)); const add = (n.items || []).filter((t) => !ids.has(t.id)); items = items.concat(add); render(); if (!add.length) $("#more-btn")?.remove(); }
        catch { e.target.textContent = "Load more"; e.target.disabled = false; toast("Couldn't load more"); }
      });
    };
    render();
  } catch { if (isCurrent(tok)) view.innerHTML = head(mood.label, "") + errorBox("This mood couldn't load."); }
}

async function viewCollection(tok, [rawId]) {
  const id = decodeURIComponent(rawId || "");
  view.innerHTML = `<div class="hero"><div class="skeleton" style="width:200px;height:200px"></div><div><div class="skeleton" style="height:40px;width:60%"></div></div></div>` + skeletonRows();
  try {
    const d = await api.browse(id);
    if (!isCurrent(tok)) return;
    const items = d.items || [];
    const lid = registerList(items);
    const kind = id.split("-")[1] || "collection";
    view.innerHTML = `<header class="hero">${img(d.thumbnail, d.title)}<div><div class="eyebrow">${esc(kind)}</div><h1 class="clip2">${esc(d.title)}</h1><p class="sub clip2">${esc(d.subtitle)} · ${items.length} songs</p>
      <div class="actions"><button class="btn primary" data-action="play-list" data-list="${lid}">${icon("play",16)}Play</button><button class="btn" data-action="shuffle-list" data-list="${lid}">${icon("shuffle",16)}Shuffle</button><button class="btn" data-action="save-collection" data-list="${lid}" data-name="${esc(d.title)}">${icon("plus",16)}Save as playlist</button></div></div></header>
      ${items.length ? trackRows(items) : empty("note", "No songs here", "This collection is empty.")}`;
  } catch { if (isCurrent(tok)) view.innerHTML = errorBox("This collection couldn't load."); }
}

function viewLibrary(tok, [tab = "playlists"]) {
  const tabs = [["playlists", "Playlists"], ["liked", "Liked Songs"], ["recent", "Recently Played"]];
  let body = "";
  if (tab === "liked") {
    const l = S.state.liked;
    body = l.length ? `<div class="section-head"><h2>${l.length} liked song${l.length === 1 ? "" : "s"}</h2><div style="display:flex;gap:8px"><button class="btn" data-action="shuffle-list" data-list="${registerList(l)}">${icon("shuffle",16)}Shuffle</button><button class="btn primary" data-action="play-list" data-list="${registerList(l)}">${icon("play",16)}Play</button></div></div>${trackRows(l)}`
      : empty("heart", "Songs you like will appear here", "Tap the heart on any song to save it.", `<a class="btn primary" href="#/search">Find songs</a>`);
  } else if (tab === "recent") {
    const r = S.state.recent;
    body = r.length ? `<div class="section-head"><h2>Recently played</h2><div style="display:flex;gap:8px"><button class="btn" data-action="clear-recent">Clear</button><button class="btn primary" data-action="play-list" data-list="${registerList(r)}">${icon("play",16)}Play</button></div></div>${trackRows(r, { showTime: true })}`
      : empty("recent", "Nothing played yet", "Songs you play show up here, newest first.", `<a class="btn primary" href="#/home">Start listening</a>`);
  } else {
    const pls = S.state.playlists;
    body = `<div class="section-head"><h2>Your playlists</h2><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-action="import-xml">${icon("upload",16)}Import XML</button><button class="btn" data-action="export-xml">${icon("download",16)}Export XML</button><button class="btn primary" data-action="new-playlist">${icon("plus",16)}New playlist</button></div></div>
      <div class="pl-grid">
        <a class="pl-card" href="#/library/liked"><div class="mosaic one"><div class="ph" style="width:100%;height:100%">${icon("heartFill",40)}</div></div><h3>Liked Songs</h3><p>${S.state.liked.length} songs</p></a>
        ${pls.map((p) => `<a class="pl-card" href="#/playlist/${esc(p.id)}">${mosaic(p)}<h3 class="clip">${esc(p.name)}</h3><p>${p.tracks.length} songs</p></a>`).join("")}
      </div>`;
  }
  view.innerHTML = `<header class="page-head"><div><div class="eyebrow">Saved on this device</div><h1>Your Library</h1></div></header>
    <div class="tabs">${tabs.map(([id, l]) => `<a class="chip ${id === tab ? "active" : ""}" href="#/library/${id}">${l}</a>`).join("")}</div><section>${body}</section>`;
}

function viewPlaylist(tok, [id]) {
  const p = S.getPlaylist(id);
  if (!p) return viewNotFound("This playlist doesn't exist anymore.");
  const lid = registerList(p.tracks);
  const total = p.tracks.reduce((a, t) => a + (t.duration || 0), 0);
  view.innerHTML = `<header class="hero"><div style="width:200px">${mosaic(p)}</div><div><div class="eyebrow">Playlist</div><h1 class="clip2">${esc(p.name)}</h1><p class="sub">${p.tracks.length} songs${total ? ` · ${Math.round(total / 60)} min` : ""}</p>
    <div class="actions"><button class="btn primary" data-action="play-list" data-list="${lid}" ${p.tracks.length ? "" : "disabled"}>${icon("play",16)}Play</button><button class="btn" data-action="shuffle-list" data-list="${lid}">${icon("shuffle",16)}Shuffle</button>
    <button class="btn" data-action="rename-playlist" data-pid="${esc(p.id)}">${icon("edit",16)}Rename</button><button class="btn" data-action="export-playlist" data-pid="${esc(p.id)}">${icon("download",16)}XML</button><button class="btn danger" data-action="delete-playlist" data-pid="${esc(p.id)}">${icon("trash",16)}Delete</button></div></div></header>
    ${p.tracks.length ? trackRows(p.tracks, { playlistId: p.id }) : empty("plus", "This playlist is empty", "Use “Add to playlist” on any song to fill it up.", `<a class="btn primary" href="#/search">Find songs</a>`)}`;
}

async function viewSettings() {
  const s = S.state.settings;
  view.innerHTML = `<header class="page-head"><div><h1>Settings</h1><p class="sub">Everything is stored on this device.</p></div></header>
  <div class="settings">
    <div class="setting"><div><h3>Theme</h3><p>Accent colour for buttons and highlights.</p></div><div class="swatches">${config.themes.map((t) => `<button class="swatch ${s.theme === t.id ? "active" : ""}" data-action="theme" data-theme="${t.id}">${esc(t.label)}</button>`).join("")}</div></div>
    <div class="setting"><div><h3>Autoplay similar &amp; trending</h3><p>After the song you pick, keep playing songs with the same singers and writers, mixed with what's trending.</p></div><button class="switch" role="switch" aria-label="Autoplay similar and trending" aria-checked="${!!s.autoplayRadio}" data-action="toggle-setting" data-key="autoplayRadio"></button></div>
    <div class="setting"><div><h3>Lyrics button</h3><p>Show the lyrics button in the player.</p></div><button class="switch" role="switch" aria-label="Lyrics button" aria-checked="${!!s.showLyrics}" data-action="toggle-setting" data-key="showLyrics"></button></div>
    <div class="setting"><div><h3>Library backup</h3><p>Export likes, recent plays and playlists as an XML file, or import one.</p></div><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-action="import-xml">Import</button><button class="btn primary" data-action="export-xml">Export</button></div></div>
    <div class="setting"><div><h3>Legal</h3><p>How Swarify handles your data and the rules for using it.</p></div><div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn" href="#/privacy">Privacy Policy</a><a class="btn" href="#/terms">Terms and Conditions</a></div></div>
    <div class="setting"><div><h3>Device storage</h3><p id="cache-stats">Checking…</p></div><button class="btn danger" data-action="clear-data">Clear all data</button></div>
    <div class="setting" style="grid-template-columns:1fr"><div><h3>Keyboard shortcuts</h3><div class="kbd-list" style="margin-top:10px">
      <kbd>Space</kbd><span>Play / pause</span><kbd>Shift + Right</kbd><span>Next song</span><kbd>Shift + Left</kbd><span>Previous song</span><kbd>L</kbd><span>Like current song</span><kbd>/</kbd><span>Search</span><kbd>Esc</kbd><span>Close panels</span></div></div></div>
  </div>`;
  const st = await S.cacheStats();
  const el = $("#cache-stats"); if (!el) return;
  el.textContent = st.supported
    ? `${S.state.liked.length} liked · ${S.state.recent.length} recent · ${S.state.playlists.length} playlists · ${st.mediaEntries} cached pages${st.usage ? ` · ${(st.usage / 1048576).toFixed(1)} MB used` : ""}`
    : "This browser keeps your library in local storage only.";
}

function viewNotFound(msg = "That page doesn't exist.") {
  view.innerHTML = empty("note", "This track isn't here", msg, `<a class="btn primary" href="#/home">Go home</a>`);
}

/* ---------------- legal pages ---------------- */
const legalPage = (title, updated, sections) => {
  view.innerHTML = `<article class="legal"><header class="page-head"><div><div class="eyebrow">Legal</div><h1>${title}</h1><p class="sub">Last updated ${updated}</p></div></header>
    ${sections.map(([h, body]) => `<section><h2>${h}</h2>${body}</section>`).join("")}
    <p class="legal-nav"><a href="#/privacy">Privacy Policy</a><a href="#/terms">Terms and Conditions</a><a href="#/settings">Back to Settings</a></p></article>`;
};
function viewPrivacy() {
  legalPage("Privacy Policy", "5 December 2026", [
    ["Summary", `<p>Swarify has no accounts and does not ask for your name, email address or payment details. Your library stays on your device.</p>`],
    ["What is stored on your device", `<p>Swarify saves the following in your browser's local storage and Cache Storage:</p><ul><li>Liked Songs, Recently Played (up to 50 songs) and your playlists</li><li>Recent searches</li><li>Settings such as accent colour, volume and autoplay</li><li>Copies of music pages you opened, so they load faster</li></ul><p>This data is not sent to Swarify. You can export it as an XML file or remove it with "Clear all data" in Settings.</p>`],
    ["What is sent over the network", `<p>If this copy of Swarify is connected to a music backend, your browser asks that backend for search results, song details, lyrics and audio, so your search text and the songs you play are part of those requests. Cover art is loaded from the image servers your backend points to. If no backend is configured, Swarify makes no music requests at all.</p>`],
    ["Server logs", `<p>The hosting provider that runs Swarify may keep standard technical logs, such as IP address, time and requested address, for security and reliability. Swarify does not use these logs to build a profile of you.</p>`],
    ["Cookies, analytics and ads", `<p>Swarify does not set advertising cookies, show ads or use analytics trackers.</p>`],
    ["Children", `<p>Swarify is not directed at children under 13 and does not knowingly collect information from them.</p>`],
    ["Changes", `<p>If this policy changes, the date at the top of this page will be updated.</p>`],
  ]);
}
function viewTerms() {
  legalPage("Terms and Conditions", "5 December 2026", [
    ["Using Swarify", `<p>Swarify is a free music player for personal, non-commercial listening. By using it you agree to these terms.</p>`],
    ["Content and copyright", `<p>${esc(DISCLAIMER)} Swarify streams content and claims no ownership of songs, lyrics, artwork or metadata.</p><p>You may not download, record, redistribute or publicly perform content streamed through Swarify.</p>`],
    ["Availability", `<p>Songs, lyrics and artwork come from whatever backend this copy of Swarify is connected to. They can change, be removed or be unavailable in your region at any time. Swarify is provided "as is", without any warranty.</p>`],
    ["Your library", `<p>Your likes, playlists and history are stored only on your device. Clearing your browser data, or using "Clear all data", deletes them. Export an XML backup from Settings if you want to keep a copy.</p>`],
    ["Acceptable use", `<p>Do not use Swarify to overload or attack its servers, to scrape content in bulk, or to break the law.</p>`],
    ["Limitation of liability", `<p>To the extent allowed by law, Swarify is not liable for any loss arising from use of the app, including loss of locally stored data.</p>`],
    ["Changes", `<p>These terms may be updated. Continuing to use Swarify after a change means you accept the updated terms.</p>`],
  ]);
}

/* ---------------- router ---------------- */
const routes = { home: viewHome, search: viewSearch, moods: viewMoods, mood: viewMood, collection: viewCollection, library: viewLibrary, playlist: viewPlaylist, settings: viewSettings, privacy: viewPrivacy, terms: viewTerms };
function route() {
  closeMenu();
  const [name = "home", ...params] = location.hash.replace(/^#\/?/, "").split("/");
  const fn = routes[name];
  const tok = ++renderToken;
  reg.clear(); lists.clear();
  if (P.player.current) remember(P.player.current);
  document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("active", a.dataset.nav === name || (name === "mood" && a.dataset.nav === "moods") || (name === "playlist" && a.dataset.nav === "library")));
  document.querySelectorAll("#side-playlists a").forEach((a) => a.classList.toggle("active", location.hash === a.getAttribute("href")));
  if (!fn) viewNotFound(); else fn(tok, params);
  scroller.scrollTop = 0;
}
window.addEventListener("hashchange", route);
const rerender = () => {
  const top = scroller.scrollTop;
  const name = location.hash.replace(/^#\/?/, "").split("/")[0] || "home";
  // live-data views would refetch; local views re-render instantly
  if (["library", "playlist", "settings", "moods"].includes(name)) { route(); scroller.scrollTop = top; }
  else refreshLikeButtons();
};
function refreshLikeButtons() {
  document.querySelectorAll('[data-action="like"]').forEach((b) => {
    const on = S.isLiked(b.dataset.id);
    b.classList.toggle("on", on); b.innerHTML = on ? icon("heartFill") : icon("heart"); b.setAttribute("aria-pressed", on); b.setAttribute("aria-label", on ? "Unlike" : "Like");
  });
}
function markPlaying() {
  const cur = P.player.current?.id;
  document.querySelectorAll(".track").forEach((r) => {
    const on = r.dataset.id === cur; r.classList.toggle("playing", on);
    const n = r.querySelector(".n"); if (n) n.innerHTML = on ? icon("note", 16) : String(+r.dataset.i + 1);
  });
}

/* ---------------- sidebar ---------------- */
function renderSidebar() {
  $("#side-liked-count").textContent = S.state.liked.length || "";
  $("#side-playlists").innerHTML = S.state.playlists.map((p) => `<a href="#/playlist/${esc(p.id)}" class="${location.hash === `#/playlist/${p.id}` ? "active" : ""}">${esc(p.name)}</a>`).join("");
}

/* ---------------- player bar ---------------- */
const bar = $("#player");
const np = $("#np");
const scrubber = createScrubber({ audio: P.player.audio, seek: P.seek, onPreview: updateTime, onFinish: renderPlayer });
scrubber.bind(bar);
scrubber.bind(np);
const playIcon = (t, a, size = 20) => P.player.loading && t && !a.paused ? `<span class="spin">${icon("spinner", size)}</span>` : a.paused ? icon("play", size) : icon("pause", size);
const repeatLabel = () => ({ off: "Repeat off", all: "Repeat all", one: "Repeat one" })[P.player.repeat];

/* Compact bottom mini-player. Tapping the song area opens the full-screen Now Playing view. */
function renderPlayer() {
  // Playback/queue events must not replace the captured thumb during a drag.
  if (scrubber.isScrubbing) return;
  const t = P.player.current;
  const a = P.player.audio;
  if (t) remember(t);
  const vol = a.muted ? 0 : a.volume;
  bar.classList.toggle("empty", !t);
  document.body.classList.toggle("has-player", !!t);
  bar.innerHTML = `
    <input id="p-mobile-range" class="range p-progress" data-scrubber type="range" min="0" max="1000" step="any" value="0" aria-label="Seek in mini-player" ${t ? "" : "disabled"} /><output id="p-preview" class="p-preview" hidden></output>
    <div class="p-track">
      <div class="p-open" ${t ? `data-action="open-np" role="button" tabindex="0" aria-label="Open Now Playing: ${esc(t.title)}"` : ""}>
        ${t ? img(t.thumbnail, t.title) : `<div class="ph">${icon("note")}</div>`}
        <div style="min-width:0"><div class="p-title clip">${t ? esc(t.title) : "Nothing playing"}</div><div class="p-sub clip">${t ? esc(singerOf(t)) : "Pick a song to start"}</div>${P.player.error ? `<div class="p-msg">${esc(P.player.error)}</div>` : ""}</div>
      </div>
      ${t ? `<div class="p-track-actions">${likeBtn(t)}<button class="icon-btn" data-action="add-to-playlist" data-id="${esc(t.id)}" aria-label="Add to playlist" title="Add to playlist">${icon("plus")}</button></div>` : ""}
    </div>
    <div class="p-center">
      <div class="p-controls">
        <button class="icon-btn p-opt ${P.player.shuffle ? "on" : ""}" data-action="shuffle" aria-label="Shuffle" aria-pressed="${P.player.shuffle}" title="Shuffle">${icon("shuffle")}</button>
        <button class="icon-btn p-opt" data-action="prev" aria-label="Previous" title="Previous">${icon("prev")}</button>
        <button class="play-btn" data-action="toggle" aria-label="${a.paused ? "Play" : "Pause"}" ${t ? "" : "disabled"}>${playIcon(t, a)}</button>
        <button class="icon-btn" data-action="next" aria-label="Next" title="Next" ${t ? "" : "disabled"}>${icon("next")}</button>
        <button class="icon-btn p-opt ${P.player.repeat !== "off" ? "on" : ""}" data-action="repeat" aria-label="${repeatLabel()}" title="${repeatLabel()}">${icon(P.player.repeat === "one" ? "repeatOne" : "repeat")}</button>
      </div>
      <div class="p-seek"><span id="p-cur">${fmt(a.currentTime)}</span><input id="p-range" class="range" data-scrubber type="range" min="0" max="1000" step="any" value="0" aria-label="Seek" ${t ? "" : "disabled"} /><span id="p-dur">${fmt(a.duration || t?.duration)}</span></div>
    </div>
    <div class="p-right">
      <button class="ap-btn ${P.autoplayOn() ? "on" : ""}" data-action="autoplay" aria-pressed="${P.autoplayOn()}" aria-label="Autoplay similar and trending" title="Autoplay similar and trending songs">${icon("autoplay", 18)}<span>Autoplay</span></button>
      ${S.state.settings.showLyrics ? `<button class="icon-btn ${!$("#lyrics").hidden ? "on" : ""}" data-action="lyrics" aria-label="Lyrics" title="Lyrics">${icon("lyrics")}</button>` : ""}
      <button class="icon-btn ${!$("#queue").hidden ? "on" : ""}" data-action="queue" aria-label="Queue" title="Queue">${icon("queue")}</button>
      <button class="icon-btn" data-action="mute" aria-label="${a.muted ? "Unmute" : "Mute"}" title="Mute">${icon(vol === 0 ? "mute" : vol < 0.5 ? "volumeLow" : "volume")}</button>
      <input id="p-vol" class="range" type="range" min="0" max="100" value="${Math.round(vol * 100)}" aria-label="Volume" style="--pct:${Math.round(vol * 100)}%" />
    </div>`;
  $("#p-vol").addEventListener("input", (e) => { P.setVolume(e.target.value / 100); e.target.style.setProperty("--pct", e.target.value + "%"); });
  $("#p-vol").addEventListener("change", (e) => S.setSetting("volume", e.target.value / 100));
  if (!np.hidden) renderNowPlaying();
  updateTime();
}

/* Full-screen Now Playing view. */
function renderNowPlaying() {
  const t = P.player.current, a = P.player.audio;
  if (!t) { closeNowPlaying(); return; }
  const credit = (k, v) => `<div class="np-credit"><dt>${k}</dt><dd>${v ? esc(v) : `<span class="muted">Not listed</span>`}</dd></div>`;
  np.innerHTML = `
    <header class="np-head">
      <button class="icon-btn np-collapse" data-action="close-np" aria-label="Collapse Now Playing" title="Collapse">${icon("down", 24)}</button>
      <div class="np-context"><span>Now playing</span>${t.album ? `<b class="clip">${esc(t.album)}</b>` : ""}</div>
      <button class="icon-btn" data-action="details" data-id="${esc(t.id)}" aria-label="Song details and credits" title="Song details">${icon("info", 22)}</button>
    </header>
    <div class="np-body">
      <div class="np-art">${img(t.artwork || t.thumbnail, t.title)}</div>
      <div class="np-main">
        <div class="np-titlebar">
          <div style="min-width:0"><h2 class="np-title clip2">${esc(t.title)}</h2><p class="np-singer clip">${esc(singerOf(t))}</p></div>
          <div class="np-quick">${likeBtn(t)}<button class="icon-btn" data-action="add-to-playlist" data-id="${esc(t.id)}" aria-label="Add to playlist" title="Add to playlist">${icon("plus")}</button></div>
        </div>
        ${P.player.error ? `<p class="p-msg">${esc(P.player.error)}</p>` : ""}
        <div class="np-seek"><input id="np-range" class="range" data-scrubber type="range" min="0" max="1000" step="any" value="0" aria-label="Seek" /><div class="np-times"><span id="np-cur">${fmt(a.currentTime)}</span><span id="np-dur">${fmt(a.duration || t.duration)}</span></div></div>
        <div class="np-controls">
          <button class="icon-btn ${P.player.shuffle ? "on" : ""}" data-action="shuffle" aria-label="Shuffle" aria-pressed="${P.player.shuffle}" title="Shuffle">${icon("shuffle", 22)}</button>
          <button class="icon-btn np-skip" data-action="prev" aria-label="Previous" title="Previous">${icon("prev", 28)}</button>
          <button class="play-btn np-play" data-action="toggle" aria-label="${a.paused ? "Play" : "Pause"}">${playIcon(t, a, 28)}</button>
          <button class="icon-btn np-skip" data-action="next" aria-label="Next" title="Next">${icon("next", 28)}</button>
          <button class="icon-btn ${P.player.repeat !== "off" ? "on" : ""}" data-action="repeat" aria-label="${repeatLabel()}" title="${repeatLabel()}">${icon(P.player.repeat === "one" ? "repeatOne" : "repeat", 22)}</button>
        </div>
        <div class="np-tools">
          <button class="btn ${!$("#lyrics").hidden ? "on" : ""}" data-action="lyrics">${icon("lyrics", 18)}Lyrics</button>
          <button class="btn ${!$("#queue").hidden ? "on" : ""}" data-action="queue">${icon("queue", 18)}Queue</button>
          <button class="btn ${P.autoplayOn() ? "on" : ""}" data-action="autoplay" aria-pressed="${P.autoplayOn()}">${icon("autoplay", 18)}Autoplay</button>
        </div>
        <dl class="np-credits">${credit("Song", t.title)}${credit("Singer(s)", singerOf(t))}${credit("Writer(s) / Lyricist(s)", t.writer)}${t.composer ? credit("Composer", t.composer) : ""}</dl>
        <div class="np-legal">${viaBadge()}<p>${esc(DISCLAIMER)}</p></div>
      </div>
    </div>`;
}
let npReturnFocus = null;
function openNowPlaying() {
  if (!P.player.current) return;
  npReturnFocus = document.activeElement;
  np.hidden = false;
  document.body.classList.add("np-open");
  renderNowPlaying();
  updateTime();
  $(".np-collapse", np)?.focus();
}
function closeNowPlaying() {
  if (np.hidden) return;
  scrubber.cancel();
  np.hidden = true;
  document.body.classList.remove("np-open");
  (npReturnFocus && document.contains(npReturnFocus) ? npReturnFocus : $(".p-open", bar))?.focus?.();
}

function updateTime() {
  const a = P.player.audio;
  const ready = Number.isFinite(a.duration) && a.duration > 0;
  const fraction = scrubber.previewFraction ?? (ready ? a.currentTime / a.duration : 0);
  const pct = Math.max(0, Math.min(100, fraction * 100));
  const time = scrubber.isScrubbing && ready ? fraction * a.duration : a.currentTime;
  const cur = fmt(time), dur = fmt(ready ? a.duration : P.player.current?.duration);
  for (const [r, c, d] of [["#p-range", "#p-cur", "#p-dur"], ["#np-range", "#np-cur", "#np-dur"]]) {
    const range = $(r); if (!range) continue;
    range.value = String(pct * 10);
    range.disabled = !ready;
    range.setAttribute("aria-valuetext", `${cur} / ${dur}`);
    range.style.setProperty("--pct", pct + "%");
    $(c).textContent = cur; $(d).textContent = dur;
  }
  const mobile = $("#p-mobile-range");
  if (mobile) { mobile.value = String(pct * 10); mobile.disabled = !ready; mobile.style.setProperty("--pct", pct + "%"); mobile.setAttribute("aria-valuetext", `${cur} / ${dur}`); }
  const preview = $("#p-preview");
  if (preview) { preview.hidden = !scrubber.isScrubbing || !np.hidden; preview.textContent = cur; }
  syncLyrics();
}
P.onPlayer((reason) => {
  if (reason === "track") scrubber.cancel();
  if (reason === "time") return updateTime();
  renderPlayer();
  if (reason === "track") { markPlaying(); if (!$("#lyrics").hidden) loadLyrics(); document.title = `${P.player.current.title} · Swarify`; }
  if (!$("#queue").hidden && (reason === "track" || reason === "queue" || reason === "mode")) renderQueue();
});

/* ---------------- panels: lyrics & queue ---------------- */
let lyricLines = [], lyricsFor = "";
function openPanel(id) {
  const other = id === "lyrics" ? "#queue" : "#lyrics";
  $(other).hidden = true;
  const p = $("#" + id);
  p.hidden = !p.hidden;
  if (!p.hidden) id === "lyrics" ? loadLyrics() : renderQueue();
  renderPlayer();
}
async function loadLyrics() {
  const body = $("#lyrics-body"), t = P.player.current;
  if (!t) { body.innerHTML = empty("lyrics", "No song playing", "Play something to see its lyrics."); return; }
  if (lyricsFor === t.id && body.innerHTML) return;
  lyricsFor = t.id; lyricLines = [];
  body.innerHTML = `<p class="sub">Finding lyrics for ${esc(t.title)}…</p>`;
  try {
    const d = await fetchLyrics(t);
    if (lyricsFor !== t.id) return;
    if (d?.syncedLyrics) {
      lyricLines = d.syncedLyrics.split("\n").map((l) => { const m = /^\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)$/.exec(l); return m ? { at: +m[1] * 60 + +m[2], text: m[3] } : null; }).filter((x) => x && x.text);
      body.innerHTML = lyricLines.map((l, i) => `<p class="lyrics-line" data-li="${i}">${esc(l.text)}</p>`).join("");
      syncLyrics();
    } else if (d?.plainLyrics) body.innerHTML = `<div class="lyrics-plain">${esc(d.plainLyrics)}</div>`;
    else body.innerHTML = empty("lyrics", "No lyrics found", "We couldn't find lyrics for this song.");
  } catch { if (lyricsFor === t.id) body.innerHTML = empty("lyrics", "Lyrics unavailable", "Check your connection and try again."); }
}
let lastLi = -1;
function syncLyrics() {
  if (!lyricLines.length || $("#lyrics").hidden) return;
  const now = P.player.audio.currentTime;
  let i = -1; for (let k = 0; k < lyricLines.length; k++) if (lyricLines[k].at <= now + 0.2) i = k; else break;
  if (i === lastLi) return; lastLi = i;
  document.querySelectorAll(".lyrics-line").forEach((el) => el.classList.toggle("now", +el.dataset.li === i));
  document.querySelector(`.lyrics-line[data-li="${i}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
}
function renderQueue() {
  const body = $("#queue-body"), q = P.player.queue, idx = P.player.index, on = P.autoplayOn();
  const apRow = `<div class="q-auto"><div><b>Autoplay similar &amp; trending</b><small>${P.player.recommending ? "Finding similar songs…" : on ? "Same singers &amp; writers, plus 30% trending" : "Off: playback stops when the queue ends"}</small></div><button class="switch" role="switch" aria-label="Autoplay similar and trending" aria-checked="${on}" data-action="autoplay"></button></div>`;
  if (!q.length) { body.innerHTML = apRow + empty("queue", "Your queue is empty", "Play a song and similar songs will line up here."); return; }
  q.forEach(remember);
  const last = q.length - 1;
  const row = (t, i) => {
    const now = i === idx;
    return `<div class="q-item ${now ? "now" : ""}" data-action="jump" data-qi="${i}" data-id="${esc(t.id)}" ${now ? "" : 'draggable="true"'} role="button" tabindex="0" aria-label="${now ? "Now playing" : "Play"} ${esc(t.title)}">
      ${now ? "" : `<span class="q-grip" aria-hidden="true" title="Drag to reorder">${icon("grip",16)}</span>`}${img(t.artwork || t.thumbnail)}
      <div style="min-width:0"><div class="t-title clip">${esc(t.title)}</div><div class="t-sub clip">${subLine(t)}</div>${t.rec && t.reason ? `<span class="tag ${t.reason === "Trending" ? "hot" : ""}">${esc(t.reason)}</span>` : ""}</div>
      ${now ? `<span class="q-now">${icon("note", 18)}</span>` : `<div class="q-ctl"><button class="icon-btn" data-action="q-up" data-qi="${i}" aria-label="Move ${esc(t.title)} up" ${i <= idx + 1 ? "disabled" : ""}>${icon("arrowUp",16)}</button><button class="icon-btn" data-action="q-down" data-qi="${i}" aria-label="Move ${esc(t.title)} down" ${i >= last ? "disabled" : ""}>${icon("arrowDown",16)}</button><button class="icon-btn" data-action="dequeue" data-qi="${i}" aria-label="Remove ${esc(t.title)} from queue">${icon("close",16)}</button></div>`}
    </div>`;
  };
  const up = q.map((t, i) => [t, i]).filter(([, i]) => i > idx);
  const manual = up.filter(([t]) => !t.rec), rec = up.filter(([t]) => t.rec);
  body.innerHTML = apRow + `<div class="q-label">Now playing</div>${row(q[idx], idx)}` +
    (manual.length ? `<div class="q-label">Next in queue</div>${manual.map(([t, i]) => row(t, i)).join("")}` : "") +
    (rec.length || P.player.recommending ? `<div class="q-label">Up Next (Recommended)</div>${rec.map(([t, i]) => row(t, i)).join("")}${P.player.recommending ? `<p class="sub" style="padding:6px">Finding similar songs…</p>` : ""}` : "");
}
// drag to reorder in the queue panel
let dragFrom = -1;
$("#queue-body").addEventListener("dragstart", (e) => { const r = e.target.closest(".q-item[draggable]"); if (!r) return; dragFrom = +r.dataset.qi; e.dataTransfer.effectAllowed = "move"; r.classList.add("dragging"); });
$("#queue-body").addEventListener("dragover", (e) => { if (dragFrom >= 0 && e.target.closest(".q-item[draggable]")) e.preventDefault(); });
$("#queue-body").addEventListener("drop", (e) => { const r = e.target.closest(".q-item[draggable]"); if (!r || dragFrom < 0) return; e.preventDefault(); P.moveInQueue(dragFrom, +r.dataset.qi); dragFrom = -1; });
$("#queue-body").addEventListener("dragend", () => { dragFrom = -1; document.querySelectorAll(".q-item.dragging").forEach((r) => r.classList.remove("dragging")); });

/* ---------------- song details & credits ---------------- */
function showDetails(t) {
  const row = (k, v) => `<dt>${k}</dt><dd>${v ? esc(v) : `<span class="muted">Not listed</span>`}</dd>`;
  dialog.innerHTML = `<div class="details">
    <div class="details-art">${img(t.artwork || t.thumbnail, t.title)}</div>
    <div class="eyebrow">Song details</div><h2 class="clip2">${esc(t.title || "Unknown song")}</h2>
    <dl>${row("Singer(s)", singerOf(t))}${row("Writer(s) / Lyricist(s)", t.writer)}${row("Composer", t.composer)}${row("Album", t.album)}${row("Language", cap(t.language))}${row("Year", t.year)}${row("Mood", cap(t.mood))}${row("Label", t.label)}${t.copyright ? row("Copyright", t.copyright) : ""}</dl>
    <p class="details-via">${viaBadge()}${t.isTrending ? ` <span class="tag hot">Trending</span>` : ""}</p>
    <p class="fine">${esc(DISCLAIMER)}</p>
    <div class="row"><button class="btn primary" data-close>Close</button></div></div>`;
  dialog.onclose = null;
  dialog.onclick = (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); };
  dialog.showModal();
}

/* ---------------- XML import / export ---------------- */
function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/xml" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$("#xml-file").addEventListener("change", async (e) => {
  const file = e.target.files[0]; e.target.value = "";
  if (!file) return;
  if (file.size > 10_000_000) { toast("That file is too large to import"); return; }
  try {
    const lib = xmlToLibrary(parseXml(await file.text()));
    S.importLibrary(lib, "merge");
    toast(`Imported ${lib.playlists.length} playlists and ${lib.liked.length} liked songs`);
  } catch (err) { toast("That file isn't a Swarify library XML"); }
});

/* ---------------- global actions ---------------- */
const trackFrom = (el) => reg.get(el.dataset.id);
const listFrom = (el) => lists.get(el.dataset.list || el.closest("[data-list]")?.dataset.list) || [];
const actions = {
  "play-row": (el) => { if (el.closest("[data-single]")) { const t = trackFrom(el); if (t) P.playTrack(t); return; } const list = listFrom(el.closest("[data-list]")); const i = +el.dataset.i; if (list.length) P.playList(list, i); else P.playTrack(trackFrom(el)); },
  "play-list": (el) => { const l = listFrom(el); if (l.length) P.playList(l, 0); },
  "shuffle-list": (el) => { const l = listFrom(el); if (!l.length) return; if (!P.player.shuffle) P.toggleShuffle(); P.playList(l, Math.floor(Math.random() * l.length)); },
  like: (el) => { const t = trackFrom(el); if (t) toast(S.toggleLike(t) ? "Added to Liked Songs" : "Removed from Liked Songs"); },
  "add-to-playlist": (el) => { const t = trackFrom(el); if (t) pickPlaylist(t); },
  more: (el) => { const t = trackFrom(el); if (t) trackMenu(el, t, { playlistId: el.closest("[data-playlist]")?.dataset.playlist }); },
  radio: (el) => { const t = trackFrom(el); if (t) startRadio(t); },
  "new-playlist": async () => { const name = await promptName("New playlist"); if (name) { const p = S.createPlaylist(name); toast("Playlist created"); location.hash = `#/playlist/${p.id}`; } },
  "rename-playlist": async (el) => { const p = S.getPlaylist(el.dataset.pid); const name = await promptName("Rename playlist", p.name, "Save"); if (name) S.renamePlaylist(p.id, name); },
  "delete-playlist": async (el) => { const p = S.getPlaylist(el.dataset.pid); if (await confirmBox("Delete playlist?", `“${p.name}” will be removed from this device.`)) { S.deletePlaylist(p.id); toast("Playlist deleted"); location.hash = "#/library"; } },
  "export-playlist": (el) => { const p = S.getPlaylist(el.dataset.pid); download(`${p.name.replace(/[^\w-]+/g, "_")}.xml`, playlistToXml(p)); },
  "save-collection": (el) => { const l = listFrom(el); if (!l.length) return; const p = S.savePlaylistFrom(el.dataset.name || "Saved playlist", l); toast(`Saved “${p.name}” to your library`); },
  "export-xml": () => { download(`swarify-library-${new Date().toISOString().slice(0, 10)}.xml`, libraryToXml(S.state)); toast("Library exported"); },
  "import-xml": () => $("#xml-file").click(),
  "clear-recent": () => { S.clearRecent(); toast("Recently played cleared"); },
  "clear-history": () => { S.clearSearchHistory(); route(); },
  "clear-data": async () => { if (await confirmBox("Clear all data?", "Liked songs, recent plays, playlists and cached pages will be removed from this device.", "Clear")) { await S.clearAllData(); location.reload(); } },
  theme: (el) => { S.setSetting("theme", el.dataset.theme); applyTheme(); },
  "toggle-setting": (el) => { if (el.dataset.key === "autoplayRadio") P.toggleAutoplay(); else S.setSetting(el.dataset.key, !S.state.settings[el.dataset.key]); el.setAttribute("aria-checked", String(!!S.state.settings[el.dataset.key])); renderPlayer(); },
  autoplay: () => { P.toggleAutoplay(); toast(P.autoplayOn() ? "Autoplay on: similar & trending songs will follow" : "Autoplay off"); },
  details: (el) => { const t = trackFrom(el) || P.player.current; if (t) showDetails(t); },
  "q-up": (el) => { const i = +el.dataset.qi; P.moveInQueue(i, i - 1); },
  "q-down": (el) => { const i = +el.dataset.qi; P.moveInQueue(i, i + 1); },
  retry: () => route(),
  toggle: () => P.toggle(), next: () => P.next(), prev: () => P.prev(),
  shuffle: () => P.toggleShuffle(), repeat: () => P.cycleRepeat(), mute: () => P.toggleMute(),
  lyrics: () => openPanel("lyrics"), queue: () => openPanel("queue"),
  "close-panel": (el) => { el.closest(".panel").hidden = true; renderPlayer(); },
  "open-np": () => openNowPlaying(), "close-np": () => closeNowPlaying(),
  jump: (el) => P.jumpTo(+el.dataset.qi),
  dequeue: (el) => P.removeFromQueue(+el.dataset.qi),
};
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el || el.closest("dialog")) return;
  const fn = actions[el.dataset.action];
  if (!fn) return;
  if (el.tagName === "A") e.preventDefault();
  // inner buttons win over the row they sit in
  e.stopPropagation();
  fn(el);
});
document.addEventListener("contextmenu", (e) => {
  const row = e.target.closest(".track, .quick-item, .card[data-id], .q-item");
  const t = row && (reg.get(row.dataset.id) || P.player.queue[+row.dataset.qi]);
  if (!t) return;
  e.preventDefault();
  trackMenu({ getBoundingClientRect: () => ({ left: e.clientX, right: e.clientX + 220, top: e.clientY, bottom: e.clientY }) }, t, { playlistId: row.closest("[data-playlist]")?.dataset.playlist });
});
document.addEventListener("keydown", (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || dialog.open;
  if (e.key === "Escape") { closeMenu(); if (!$("#lyrics").hidden || !$("#queue").hidden) { $("#lyrics").hidden = true; $("#queue").hidden = true; renderPlayer(); } else if (!np.hidden) closeNowPlaying(); return; }
  if (e.key === "Enter" && !typing && document.activeElement?.matches("[data-action][role=button]")) { e.preventDefault(); document.activeElement.click(); return; }
  if (typing) return;
  if (e.code === "Space") { e.preventDefault(); P.toggle(); }
  else if (e.shiftKey && e.key === "ArrowRight") P.next();
  else if (e.shiftKey && e.key === "ArrowLeft") P.prev();
  else if (e.key.toLowerCase() === "l" && P.player.current) toast(S.toggleLike(P.player.current) ? "Added to Liked Songs" : "Removed from Liked Songs");
  else if (e.key === "/") { e.preventDefault(); location.hash = "#/search"; setTimeout(() => $("#search-input")?.focus(), 0); }
});

function applyTheme() {
  document.documentElement.dataset.theme = S.state.settings.theme || config.defaultTheme;
}

/* ---------------- boot ---------------- */
async function boot() {
  config = readConfig(await loadXml("config/app-config.xml"));
  configureApi(config.api);
  try { featured = readFeatured(await loadXml("data/playlists.xml")); } catch { featured = []; }
  await S.initStore(config);
  P.player.audio.volume = S.state.settings.volume ?? 0.8;
  applyTheme();
  S.subscribe((reason) => {
    renderSidebar();
    if (reason === "liked" || reason === "playlists" || reason === "import" || reason === "recent") {
      const name = location.hash.replace(/^#\/?/, "").split("/")[0];
      if (reason === "recent" && name !== "library") return;
      rerender();
      if (reason === "liked") renderPlayer();
    }
  });
  window.addEventListener("storage", async (e) => { if (e.key?.endsWith("library")) { await S.initStore(config); renderSidebar(); rerender(); } });
  document.querySelectorAll("[data-icon]").forEach((el) => { el.innerHTML = icon(el.dataset.icon); });
  renderSidebar();
  renderPlayer();
  if (!location.hash) history.replaceState(null, "", "#/home");
  route();
}
boot().catch((e) => { console.error(e); view.innerHTML = errorBox("Swarify couldn't start. Please reload.", false); });
