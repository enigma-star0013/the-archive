#!/usr/bin/env node
// Constellation 2.0 / M1 — pure engine unit tests.
// Run: node --experimental-strip-types scripts/test_similarity_engine.mjs
import assert from "node:assert/strict";
import {
  SIMILARITY_CONFIG,
  computeSimilarityPairs,
  findGenericTokens,
  tokenizeNoteContent,
} from "../server/src/lib/similarity.ts";

function ok(name) { console.log(`ok - ${name}`); }

// 1. Normalization: case + punctuation removed, stop words dropped.
{
  const tokens = tokenizeNoteContent("The Quick, Brown Fox!", "the QUICK brown fox jumps.");
  assert.deepEqual(tokens, ["brown", "fox", "jumps", "quick"]);
  ok("case and punctuation normalize; stop words removed");
}

// 2. Repeated words are set semantics (no inflation).
{
  const tokens = tokenizeNoteContent("Alpha alpha", "alpha alpha alpha beta gamma");
  assert.deepEqual(tokens, ["alpha", "beta", "gamma"]);
  ok("repeated words collapse to unique tokens");
}

// 3. Excessively short tokens ignored; apostrophes removed before stop-word lookup.
{
  assert.deepEqual(tokenizeNoteContent("a I", "of x to be the"), []);
  assert.deepEqual(tokenizeNoteContent("Don't stop", "it's fine"), ["fine", "stop"]);
  ok("short tokens ignored; contractions normalized");
}

// 4. Unicode support + approved Arabic/Urdu normalization only.
{
  assert.deepEqual(tokenizeNoteContent("آسمان", "کتاب\u200Cخانہ"), ["اسمان", "کتابخانہ"]);
  assert.deepEqual(tokenizeNoteContent("اردو نوٹ", "محبت دوستی"), ["اردو", "دوستی", "محبت", "نوٹ"]);
  ok("unicode tokens; alef variants and ZWNJ use the approved search normalization");
}

// 5. Identical sets score 1.0; one shared token is not enough; ordering deterministic.
{
  const notes = [
    { id: "a", tokens: ["alpha", "beta", "gamma", "delta"] },
    { id: "b", tokens: ["alpha", "beta", "gamma", "delta", "epsilon"] },
    { id: "c", tokens: ["alpha", "zeta", "eta", "theta"] },
  ];
  const pairs = computeSimilarityPairs(notes);
  assert.equal(pairs.length, 1, `only the related pair: ${JSON.stringify(pairs)}`);
  assert.equal(pairs[0].aId, "a");
  assert.equal(pairs[0].bId, "b");
  assert.equal(pairs[0].score, 1);
  assert.deepEqual(pairs[0].sharedKeywords, ["alpha", "beta", "delta", "gamma"]);
  ok("overlap coefficient is 1.0 for a subset; single-token match rejected");
}

// 6. Normalized score threshold rejects weak overlap on long notes.
{
  const notes = [
    { id: "a", tokens: ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta"] },
    { id: "b", tokens: ["alpha", "beta", "theta", "iota", "kappa", "lambda", "mu"] },
  ];
  const pairs = computeSimilarityPairs(notes);
  assert.equal(pairs.length, 0, `2/7 overlap must stay below threshold: ${JSON.stringify(pairs)}`);
  ok("minimum score threshold filters weak overlap");
}

// 7. Very short notes cannot participate.
{
  const notes = [
    { id: "a", tokens: ["xy", "zz"] },
    { id: "b", tokens: ["xy", "zz"] },
  ];
  assert.equal(computeSimilarityPairs(notes).length, 0);
  ok("notes below the meaningful-token minimum are excluded");
}

// 8. No self-links, no duplicate unordered pairs, stable output order.
{
  const notes = [
    { id: "n3", tokens: ["alpha", "beta", "gamma"] },
    { id: "n1", tokens: ["alpha", "beta", "gamma", "delta"] },
    { id: "n2", tokens: ["alpha", "beta", "gamma", "delta"] },
  ];
  const pairs = computeSimilarityPairs(notes);
  const keys = pairs.map((p) => `${p.aId}>${p.bId}`);
  assert.equal(new Set(keys).size, keys.length);
  for (const p of pairs) assert.ok(p.aId < p.bId, `canonical order ${p.aId} < ${p.bId}`);
  const sorted = [...pairs].sort((x, y) => (x.aId < y.aId ? -1 : x.aId > y.aId ? 1 : x.bId < y.bId ? -1 : x.bId > y.bId ? 1 : 0));
  assert.deepEqual(keys, sorted.map((p) => `${p.aId}>${p.bId}`));
  ok("canonical pairs, no duplicates, deterministic ordering");
}

// 9. Generic-token suppression activates only for larger corpora.
{
  const sets = new Map();
  for (let i = 0; i < 60; i++) {
    const tokens = [];
    if (i < 40) tokens.push("common");
    if (i < 2) tokens.push("rare");
    tokens.push(`unique${i}`);
    sets.set(`n${i}`, tokens);
  }
  const generic = findGenericTokens(sets);
  assert.ok(generic.has("common"), "common token suppressed on a 60-note corpus");
  assert.ok(!generic.has("rare"), "rare token retained");
  const small = new Map([["a", ["common"]], ["b", ["common"]], ["c", ["common"]]]);
  assert.equal(findGenericTokens(small).size, 0, "suppression disabled for small corpora");
  ok("document-frequency suppression is corpus-size gated and deterministic");
}

// 10. Incremental candidate generation matches full computation.
{
  const notes = [];
  for (let i = 0; i < 12; i++) {
    notes.push({ id: `n${String(i).padStart(2, "0")}`, tokens: ["alpha", "beta", "gamma", `token${i}`] });
  }
  const full = computeSimilarityPairs(notes);
  const incremental = computeSimilarityPairs(notes, SIMILARITY_CONFIG, { onlyFor: new Set(["n00"]) });
  const expected = full.filter((p) => p.aId === "n00" || p.bId === "n00");
  assert.deepEqual(incremental, expected);
  ok("incremental refresh produces the same pairs as a full rebuild");
}

console.log("\nSIMILARITY ENGINE TESTS: PASS");
