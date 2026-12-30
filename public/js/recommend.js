// Autoplay ranking: weighted similarity + trending blend.
//
// Pure functions (no DOM, no network) so the rules can be unit-tested
// in test/recommend.test.js. player.js gathers candidates (radio,
// same singer/writer, context search, trending); this module only
// decides which of them enter the queue and in what order:
//
//   1. score every candidate against the seed song (WEIGHTS below),
//      plus a small session term from recently played songs;
//   2. if same-language candidates exist, drop other languages
//      outright — a language drift feels wrong faster than any
//      singer/mood mismatch;
//   3. blend ~70% similar with ~30% trending, interleaved;
//   4. exclude the seed, queued and recently played songs, and
//      duplicate titles (bracketed suffixes stripped).
//
// Playability is NOT checked here; player.js probes candidates via
// api.js and re-runs buildBatch after removing unplayable songs.

/** How much each shared trait counts toward "similar". Singer weighs most. */
export const WEIGHTS = { singer: 8, writer: 3, composer: 3, language: 12, mood: 6, genre: 5, tags: 4, title: 2, album: 3, era: 2, related: 3 };
/** Share of each recommended batch taken from trending songs (70/30 blend). */
export const TRENDING_SHARE = 0.3;

const people = (s) => String(s || "").split(/,|&|\/| and /i).map((x) => x.trim().toLowerCase()).filter(Boolean);
const overlap = (a, b) => { const B = new Set(people(b)); return people(a).some((x) => B.has(x)); };
const same = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();
export const titleKey = (t) => String(t?.title || "").toLowerCase().replace(/\(.*?\)|\[.*?\]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const tokens = (s) => String(s || "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2);
const sharedTokens = (a, b) => tokens(a).some((w) => new Set(tokens(b)).has(w));
export const isTrack = (t) => !!t && typeof t.id === "string" && /^[A-Za-z0-9:_-]{1,60}$/.test(t.id) && (!t.kind || t.kind === "song") && t.playable !== false;

/** Score one candidate against the seed song; returns { score, reason }. */
export function similarity(seed, cand) {
  let score = 0; const reasons = [];
  if (overlap(seed.singer || seed.artists, cand.singer || cand.artists)) { score += WEIGHTS.singer; reasons.push("Same singer"); }
  if (seed.writer && overlap(seed.writer, cand.writer)) { score += WEIGHTS.writer; reasons.push("Same writer"); }
  if (seed.composer && overlap(seed.composer, cand.composer)) { score += WEIGHTS.composer; reasons.push("Same composer"); }
  if (same(seed.language, cand.language)) { score += WEIGHTS.language; reasons.push("Same language"); }
  if (same(seed.mood, cand.mood)) { score += WEIGHTS.mood; reasons.push("Same mood"); }
  if (same(seed.genre, cand.genre)) { score += WEIGHTS.genre; reasons.push("Same genre"); }
  if (sharedTokens(seed.tags, cand.tags)) { score += WEIGHTS.tags; reasons.push("Matching tags"); }
  if (sharedTokens(seed.title, cand.title)) { score += WEIGHTS.title; }
  if (same(seed.album, cand.album)) { score += WEIGHTS.album; reasons.push("Same album"); }
  if (seed.year && cand.year && Math.abs(seed.year - cand.year) <= 3) { score += WEIGHTS.era; }
  if (cand.related) { score += WEIGHTS.related; if (!reasons.length) reasons.push("Similar sound"); }
  return { score, reason: reasons[0] || "Similar" };
}

/**
 * Build the next batch of recommendations after `seed`.
 * - similar: candidate songs (radio, same singer/writer searches); `related: true` marks radio picks
 * - trending: trending songs to blend in
 * - excludeIds / excludeTitles: songs already queued or played recently (no immediate repeats)
 */
export function buildBatch({ seed, similar = [], trending = [], recent = [], excludeIds = [], excludeTitles = [], size = 10, trendingShare = TRENDING_SHARE }) {
  const ids = new Set(excludeIds); ids.add(seed.id);
  const titles = new Set(excludeTitles); titles.add(titleKey(seed));
  const take = (t) => { const k = titleKey(t); if (!t?.id || ids.has(t.id) || titles.has(k)) return false; ids.add(t.id); titles.add(k); return true; };

  const candidates = [...similar, ...trending].filter(isTrack);
  const hasLanguage = seed.language && candidates.some((t) => same(seed.language, t.language) && !ids.has(t.id) && !titles.has(titleKey(t)));
  const allowed = (t) => isTrack(t) && (!hasLanguage || same(seed.language, t.language));
  const scoreFor = (t) => {
    const active = similarity(seed, t);
    const session = recent.slice(0, 5).reduce((best, r) => Math.max(best, similarity(r, t).score), 0);
    return { ...active, score: active.score + session * 0.15 };
  };
  const ranked = similar.filter(allowed)
    .map((t, i) => ({ t, i, ...scoreFor(t) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i);
  const sim = [];
  for (const x of ranked) if (take(x.t)) sim.push({ ...x.t, rec: true, reason: x.reason });
  const trend = [];
  const matchingTrait = (t) => similarity(seed, t).score - (same(seed.language, t.language) ? WEIGHTS.language : 0) > 0;
  const hasTrait = candidates.filter(allowed).some(matchingTrait);
  const popular = trending.filter(allowed).filter((t) => !hasTrait || matchingTrait(t)).map((t, i) => ({ t, i, ...scoreFor(t) })).filter((x) => !ranked.length || x.score > 0).sort((a, b) => b.score - a.score || a.i - b.i);
  // Reserve only the similar quota, so popular songs shared by both feeds can
  // still enter the blend instead of being silently consumed by the first feed.
  const similarQuota = size - Math.round(size * trendingShare);
  for (const x of popular) {
    const at = sim.findIndex((t) => t.id === x.t.id);
    if (at >= similarQuota) { const [t] = sim.splice(at, 1); ids.delete(t.id); titles.delete(titleKey(t)); }
    if (take(x.t)) trend.push({ ...x.t, isTrending: true, rec: true, reason: "Trending" });
  }

  let nTrend = Math.round(size * trendingShare);
  let nSim = size - nTrend;
  if (sim.length < nSim) { nTrend += nSim - sim.length; nSim = sim.length; }
  if (trend.length < nTrend) { nSim = Math.min(sim.length, nSim + nTrend - trend.length); nTrend = trend.length; }
  const S = sim.slice(0, nSim), T = trend.slice(0, nTrend);

  // Interleave so trending songs are spread out rather than bunched at the end.
  const out = []; let si = 0, ti = 0;
  while (si < S.length || ti < T.length) {
    const wantTrend = ti < T.length && (si >= S.length || (ti + 1) / (out.length + 1) <= trendingShare + 1e-9);
    out.push(wantTrend ? T[ti++] : S[si++]);
  }
  return out;
}
