// Audio engine: one live queue, matching autoplay and Media Session controls.
import { streamUrl, api, playableTrack } from "./api.js";
import { recordPlay, state as store, slim, setSetting } from "./store.js";
import { buildBatch, titleKey, isTrack } from "./recommend.js";

const audio = new Audio();
audio.preload = "auto";
const listeners = new Set();
export const player = {
  audio, queue: [], index: -1, shuffle: false, repeat: "off",
  loading: false, error: "", recommending: false,
  get current() { return this.queue[this.index] || null; },
  get upcoming() { return this.queue.slice(this.index + 1).filter((t) => !failed.has(t.id)).length; },
};
const failed = new Set();
const emit = (reason) => listeners.forEach((fn) => fn(reason));
export const onPlayer = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const autoplayOn = () => store.settings.autoplayRadio !== false;
const LOW_WATER = 2, BATCH = 10;
let loadSeq = 0, fillSeq = 0, filling = null, retryTimer = null, errorTimer = null;
let recordedSeq = -1, searchPage = 0, retryCount = 0;
audio.volume = store.settings.volume ?? 0.8;

function clearTimers() { clearTimeout(retryTimer); clearTimeout(errorTimer); retryTimer = null; errorTimer = null; }
function resetRecommendations() {
  fillSeq++; filling = null; player.recommending = false;
  searchPage = 0; retryCount = 0; failed.clear(); clearTimers();
}
function reportFailure(seq) {
  if (seq !== loadSeq || !player.current || failed.has(player.current.id)) return;
  failed.add(player.current.id);
  player.loading = false;
  player.error = "This song is unavailable. Trying the next song.";
  emit("error");
  clearTimeout(errorTimer);
  errorTimer = setTimeout(() => { if (seq === loadSeq) next(); }, 300);
}
async function startAudio(seq) {
  try { await audio.play(); }
  catch (e) {
    if (seq !== loadSeq || e?.name === "AbortError") return;
    if (e?.name === "NotAllowedError") {
      player.loading = false; player.error = "Tap Play to continue."; emit("state");
    } else reportFailure(seq);
  }
}
function load(i, autoplay = true) {
  const t = player.queue[i];
  if (!isTrack(t) || failed.has(t.id)) return;
  clearTimers();
  const seq = ++loadSeq;
  audio.pause();
  player.index = i; player.error = ""; player.loading = true;
  audio.src = streamUrl(t.id);
  audio.load();
  updateMediaSession(t);
  emit("track");
  // Start filling synchronously, including single-song search playback.
  ensureUpcoming();
  if (autoplay) startAudio(seq);
}

const trendingCache = { at: 0, list: [] };
async function trendingSongs() {
  if (Date.now() - trendingCache.at < 600000 && trendingCache.list.length) return trendingCache.list;
  try { const list = await api.trending(); trendingCache.list = Array.isArray(list) ? list : []; trendingCache.at = Date.now(); } catch {}
  return trendingCache.list;
}
const firstName = (s) => String(s || "").split(/,|&|\//)[0].trim();
const asList = (list) => Array.isArray(list) ? list : [];

export function recommendFrom(seed) {
  if (!seed || !autoplayOn()) return Promise.resolve(0);
  if (filling) return filling;
  const seq = fillSeq;
  const page = searchPage = searchPage % 20 + 1;
  player.recommending = true; emit("queue");
  const task = (async () => {
    const singer = firstName(seed.singer || seed.artists), writer = firstName(seed.writer);
    const context = [seed.language, seed.mood || seed.genre || "hits"].filter(Boolean).join(" ");
    const [radio, bySinger, byWriter, contextual, trending] = await Promise.all([
      api.radio(seed.id).catch(() => []),
      singer ? api.search(singer, "songs", page).catch(() => []) : [],
      writer && writer !== singer ? api.search(writer, "songs", page).catch(() => []) : [],
      context ? api.search(context, "songs", page).catch(() => []) : [],
      trendingSongs(),
    ]);
    if (seq !== fillSeq || !autoplayOn()) return 0;
    const similar = [...asList(radio).map((t) => ({ ...t, related: true })), ...asList(bySinger), ...asList(byWriter), ...asList(contextual)];
    const popular = [...asList(trending), ...asList(contextual).map((t) => ({ ...t, isTrending: true }))];
    const rejected = new Set(failed);
    const verified = [];
    // Re-rank after unavailable songs are removed; at most 30 probes per fill.
    for (let round = 0; round < 3 && verified.length < BATCH; round++) {
      const batch = buildBatch({
        seed, similar, trending: popular, recent: store.recent.slice(0, 5), size: BATCH - verified.length,
        excludeIds: [...player.queue.map((t) => t.id), ...store.recent.slice(0, 25).map((t) => t.id), ...rejected, ...verified.map((t) => t.id)],
        excludeTitles: [...player.queue, ...store.recent.slice(0, 25), ...verified].map(titleKey),
      });
      if (!batch.length) break;
      // Limit concurrency so validation does not flood the music service.
      for (let at = 0; at < batch.length; at += 3) {
        const group = batch.slice(at, at + 3);
        const checks = await Promise.all(group.map((t) => playableTrack(t)));
        if (seq !== fillSeq || !autoplayOn()) return 0;
        group.forEach((t, i) => { if (checks[i]) verified.push(t); else rejected.add(t.id); });
      }
    }
    if (seq !== fillSeq || !autoplayOn()) return 0;
    // Manual queue edits can happen during the probes: deduplicate again now.
    const ids = new Set(player.queue.map((t) => t.id));
    const titles = new Set(player.queue.map(titleKey));
    const additions = verified.filter((t) => {
      const title = titleKey(t);
      if (ids.has(t.id) || titles.has(title)) return false;
      ids.add(t.id); titles.add(title); return true;
    }).map((t) => ({ ...slim(t), rec: true, reason: t.reason }));
    player.queue.push(...additions);
    return additions.length;
  })().catch(() => 0).finally(() => {
    // A cancelled fill must never clear the newer session's active request.
    if (seq === fillSeq && filling === task) {
      filling = null; player.recommending = false; emit("queue");
    }
  });
  filling = task;
  return task;
}
function scheduleRetry() {
  if (retryTimer || retryCount >= 3 || !autoplayOn() || !player.current) return;
  const seq = loadSeq;
  retryTimer = setTimeout(async () => {
    retryTimer = null; retryCount++;
    if (seq !== loadSeq || !autoplayOn()) return;
    const added = await recommendFrom(player.current);
    if (seq !== loadSeq || !autoplayOn()) return;
    if (added) { retryCount = 0; if (audio.ended || failed.has(player.current.id)) next(); }
    else scheduleRetry();
  }, 2000 * (retryCount + 1));
}
function ensureUpcoming() {
  if (!autoplayOn() || player.repeat === "all" || !player.current || player.upcoming > LOW_WATER) return;
  const seq = loadSeq;
  recommendFrom(player.current).then((n) => {
    if (seq === loadSeq && !n && player.upcoming <= LOW_WATER) scheduleRetry();
  });
}

export function playList(tracks, start = 0) {
  const songs = tracks.filter(isTrack).map(slim);
  if (!songs.length) return;
  const first = songs.findIndex((t) => t.id === tracks[start]?.id);
  resetRecommendations(); player.queue = songs; load(Math.max(0, first));
}
export function playTrack(track) {
  if (!isTrack(track)) return;
  resetRecommendations(); player.queue = [slim(track)]; load(0);
}
export function playNext(track) {
  if (!isTrack(track)) return;
  if (!player.current) return playTrack(track);
  player.queue.splice(player.index + 1, 0, slim(track)); emit("queue");
}
export function addToQueue(track) {
  if (!isTrack(track)) return;
  if (!player.current) return playTrack(track);
  let at = player.queue.findIndex((t, i) => i > player.index && t.rec);
  if (at < 0) at = player.queue.length;
  player.queue.splice(at, 0, slim(track)); emit("queue");
}
export function removeFromQueue(i) {
  if (i === player.index || !player.queue[i]) return;
  player.queue.splice(i, 1); if (i < player.index) player.index--;
  emit("queue"); ensureUpcoming();
}
export function moveInQueue(from, to) {
  if (from === to || from <= player.index || to <= player.index || !player.queue[from] || to >= player.queue.length) return;
  const [track] = player.queue.splice(from, 1); player.queue.splice(to, 0, track); emit("queue");
}
export function jumpTo(i) { load(i); }
export function setAutoplay(on) {
  setSetting("autoplayRadio", !!on);
  if (!on) { fillSeq++; filling = null; player.recommending = false; clearTimeout(retryTimer); retryTimer = null; }
  emit("mode"); if (on) { retryCount = 0; ensureUpcoming(); }
}
export function toggleAutoplay() { setAutoplay(!autoplayOn()); }
export function toggle() {
  if (!player.current) return;
  if (audio.paused) {
    if (failed.has(player.current.id)) { failed.delete(player.current.id); load(player.index); }
    else startAudio(loadSeq);
  } else { audio.pause(); player.loading = false; emit("state"); }
}
export async function next(auto = false) {
  if (!player.current) return;
  if (auto && player.repeat === "one" && !failed.has(player.current.id)) { audio.currentTime = 0; startAudio(loadSeq); return; }
  const seq = loadSeq;
  const choose = () => {
    const upcoming = player.queue.map((t, i) => ({ t, i })).filter(({ t, i }) => i > player.index && !failed.has(t.id));
    return (player.shuffle ? upcoming[Math.floor(Math.random() * upcoming.length)] : upcoming[0])?.i;
  };
  let i = choose();
  if (i === undefined && player.repeat === "all") i = player.queue.findIndex((t) => !failed.has(t.id));
  if (i === undefined && autoplayOn()) {
    player.loading = true; emit("state");
    await recommendFrom(player.current);
    if (seq !== loadSeq) return;
    i = choose();
  }
  if (i !== undefined && i >= 0) { load(i); return; }
  player.loading = false;
  if (autoplayOn()) { player.error = "Finding more matching songs."; scheduleRetry(); }
  emit("state");
}
export function prev() {
  if (!player.current) return;
  if (audio.currentTime > 3 || player.index <= 0) { seek(0); return; }
  let i = player.index - 1;
  while (i >= 0 && failed.has(player.queue[i].id)) i--;
  if (i >= 0) load(i);
}
export function seek(fraction) {
  if (!Number.isFinite(audio.duration) || audio.duration <= 0 || !Number.isFinite(fraction)) return false;
  try {
    audio.currentTime = Math.max(0, Math.min(1, fraction)) * audio.duration;
    emit("time");
    return true;
  } catch { return false; }
}
export function setVolume(v) { if (Number.isFinite(v)) audio.volume = Math.max(0, Math.min(1, v)); audio.muted = false; emit("volume"); }
export function toggleMute() { audio.muted = !audio.muted; emit("volume"); }
export function toggleShuffle() { player.shuffle = !player.shuffle; emit("mode"); }
export function cycleRepeat() { player.repeat = player.repeat === "off" ? "all" : player.repeat === "all" ? "one" : "off"; emit("mode"); }

audio.addEventListener("playing", () => {
  player.loading = false; player.error = "";
  if (player.current && recordedSeq !== loadSeq) { recordedSeq = loadSeq; recordPlay(player.current); }
  if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing";
  emit("state");
});
audio.addEventListener("pause", () => { if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused"; emit("state"); });
audio.addEventListener("play", () => emit("state"));
audio.addEventListener("waiting", () => { player.loading = true; emit("state"); });
audio.addEventListener("canplay", () => { player.loading = false; emit("state"); });
audio.addEventListener("timeupdate", () => { emit("time"); if (audio.duration - audio.currentTime < 20) ensureUpcoming(); });
audio.addEventListener("loadedmetadata", () => emit("time"));
audio.addEventListener("ended", () => next(true));
audio.addEventListener("error", () => { if (audio.getAttribute("src")) reportFailure(loadSeq); });

function updateMediaSession(t) {
  if (!("mediaSession" in navigator) || typeof MediaMetadata === "undefined") return;
  const art = t.artwork || t.thumbnail;
  navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.singer || t.artists, album: t.album || "Streamed by Swarify", artwork: art ? [{ src: art, sizes: "500x500", type: "image/jpeg" }] : [] });
  const handlers = { play: () => startAudio(loadSeq), pause: () => audio.pause(), nexttrack: () => next(), previoustrack: () => prev(), seekto: (d) => { if (Number.isFinite(audio.duration) && Number.isFinite(d.seekTime)) seek(d.seekTime / audio.duration); } };
  for (const [action, handler] of Object.entries(handlers)) try { navigator.mediaSession.setActionHandler(action, handler); } catch { /* optional browser support */ }
}
