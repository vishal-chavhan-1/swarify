// Tests for the autoplay ranking in public/js/recommend.js.
// Run with: npm test   (node:test, no dependencies to install)
//
// recommend.js is deliberately pure (no DOM, no network) so the ranking
// rules can be pinned down here instead of only being visible in the UI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { similarity, buildBatch, titleKey, isTrack, WEIGHTS } from "../public/js/recommend.js";

const seed = {
  id: "seed1",
  title: "Seed Song",
  singer: "Arijit Singh",
  writer: "Irshad Kamil",
  language: "Hindi",
  mood: "romance",
  genre: "bollywood",
  year: 2023,
};

test("similarity rewards shared singer, language and mood", () => {
  const close = { id: "a1", title: "Close One", singer: "Arijit Singh", language: "Hindi", mood: "romance", year: 2024 };
  const { score, reason } = similarity(seed, close);
  assert.equal(score, WEIGHTS.singer + WEIGHTS.language + WEIGHTS.mood + WEIGHTS.era);
  assert.equal(reason, "Same singer");
});

test("similarity is zero for an unrelated track", () => {
  const far = { id: "b1", title: "Far Away", singer: "Someone Else", language: "English", mood: "party", genre: "pop", year: 2010 };
  assert.equal(similarity(seed, far).score, 0);
});

test("titleKey ignores bracketed suffixes so re-releases dedupe", () => {
  assert.equal(titleKey({ title: "Tum Hi Ho (From Aashiqui 2)" }), "tum hi ho");
  assert.equal(titleKey({ title: "Tum Hi Ho [Remastered]" }), titleKey({ title: "Tum Hi Ho" }));
});

test("isTrack rejects non-songs, unplayable tracks and malformed ids", () => {
  assert.equal(isTrack({ id: "abc123", kind: "song" }), true);
  assert.equal(isTrack({ id: "abc123", kind: "album" }), false);
  assert.equal(isTrack({ id: "abc123", playable: false }), false);
  assert.equal(isTrack({ id: "has spaces!" }), false);
  assert.equal(isTrack(null), false);
});

test("buildBatch never queues the seed, excluded ids or duplicate titles", () => {
  const similar = [
    { id: "seed1", title: "Seed Song", singer: "Arijit Singh", language: "Hindi" },
    { id: "x1", title: "Same Title", singer: "Arijit Singh", language: "Hindi" },
    { id: "x2", title: "Same Title (Remix)", singer: "Arijit Singh", language: "Hindi" },
    { id: "x3", title: "Excluded One", singer: "Arijit Singh", language: "Hindi" },
  ];
  const out = buildBatch({ seed, similar, excludeIds: ["x3"], size: 10 });
  assert.deepEqual(out.map((t) => t.id), ["x1"]);
});

test("buildBatch keeps the seed language when same-language songs exist", () => {
  const similar = [
    { id: "en1", title: "English Track", singer: "Arijit Singh", language: "English", mood: "romance" },
    { id: "hi1", title: "Hindi Track", singer: "Other Singer", language: "Hindi", mood: "romance" },
  ];
  const out = buildBatch({ seed, similar, size: 10 });
  assert.deepEqual(out.map((t) => t.id), ["hi1"]);
});

test("buildBatch blends roughly 70% similar with 30% trending", () => {
  const similar = Array.from({ length: 7 }, (_, i) => ({
    id: `s${i}`, title: `Similar ${i}`, singer: "Arijit Singh", language: "Hindi", mood: "romance",
  }));
  const trending = Array.from({ length: 3 }, (_, i) => ({
    id: `t${i}`, title: `Trending ${i}`, singer: "Popular Singer", language: "Hindi", mood: "romance",
  }));
  const out = buildBatch({ seed, similar, trending, size: 10 });
  assert.equal(out.length, 10);
  assert.equal(out.filter((t) => t.isTrending).length, 3);
  assert.ok(out.every((t) => t.rec && t.reason));
});

test("buildBatch returns an empty batch when nothing is similar", () => {
  const out = buildBatch({ seed, similar: [{ id: "z1", title: "Nope", singer: "Nobody", language: "Tamil" }], size: 10 });
  assert.deepEqual(out, []);
});
