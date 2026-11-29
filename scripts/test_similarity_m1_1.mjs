#!/usr/bin/env node
// Constellation 2.0 / M1.1 — correctness remediation tests.
// Covers audit findings: global cap enforcement, incremental cap violation,
// config invalidation, posting-list staleness, deterministic selection.
// Run: node --experimental-strip-types scripts/test_similarity_m1_1.mjs
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  SIMILARITY_CONFIG,
  selectEdgesUnderCap,
  similarityConfigFingerprint,
  similarityTokenizerFingerprint,
} from "../server/src/lib/similarity.ts";
import { ensureSimilarityFresh } from "../server/src/services/similarityService.ts";

function ok(name) { console.log(`ok - ${name}`); }
function fail(name, err) { console.error(`FAIL - ${name}`); throw err; }

function makeDb() {
  const db = new DatabaseSync(":memory:");
  db.exec(`PRAGMA foreign_keys = ON`);
  db.exec(`
    CREATE TABLE notes (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      trashed_at TEXT,
      pinned INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT
    );
    CREATE TABLE note_similarity_state (
      note_id     TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
      fingerprint TEXT NOT NULL,
      tokens_json TEXT NOT NULL,
      token_count INTEGER NOT NULL DEFAULT 0,
      computed_at TEXT NOT NULL
    );
    CREATE TABLE note_similarity_edges (
      a_id            TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
      b_id            TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
      score           REAL NOT NULL CHECK (score >= 0 AND score <= 1),
      shared_keywords TEXT NOT NULL DEFAULT '[]',
      algo            TEXT NOT NULL,
      computed_at     TEXT NOT NULL,
      PRIMARY KEY (a_id, b_id),
      CHECK (a_id < b_id)
    );
    CREATE TABLE similarity_meta (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  return db;
}

function insertNote(db, id, title, body, trashedAt = null) {
  db.prepare(`INSERT INTO notes (id, title, body, trashed_at, updated_at) VALUES (?, ?, ?, ?, ?)`)
    .run(id, title, body, trashedAt, new Date().toISOString());
}

function degreeMap(db) {
  const rows = db.prepare(`SELECT a_id, b_id FROM note_similarity_edges`).all();
  const deg = new Map();
  for (const r of rows) {
    deg.set(r.a_id, (deg.get(r.a_id) ?? 0) + 1);
    deg.set(r.b_id, (deg.get(r.b_id) ?? 0) + 1);
  }
  return deg;
}

function edgeCount(db) {
  return Number(db.prepare(`SELECT COUNT(*) AS n FROM note_similarity_edges`).get().n);
}

function maxDegree(db) {
  const deg = degreeMap(db);
  let m = 0;
  for (const v of deg.values()) if (v > m) m = v;
  return m;
}

function assertInvariants(db, config = SIMILARITY_CONFIG) {
  const bad = db.prepare(`SELECT a_id, b_id FROM note_similarity_edges WHERE a_id >= b_id`).all();
  assert.equal(bad.length, 0, `canonical a<b violated: ${JSON.stringify(bad)}`);
  const dangling = db.prepare(`SELECT e.a_id, e.b_id FROM note_similarity_edges e
    LEFT JOIN notes a ON a.id = e.a_id AND a.trashed_at IS NULL
    LEFT JOIN notes b ON b.id = e.b_id AND b.trashed_at IS NULL
    WHERE a.id IS NULL OR b.id IS NULL`).all();
  assert.equal(dangling.length, 0, `dangling edges: ${JSON.stringify(dangling)}`);
  const deg = degreeMap(db);
  for (const [id, d] of deg) assert.ok(d <= config.maxEdgesPerNote, `cap violated for ${id}: ${d} > ${config.maxEdgesPerNote}`);
  for (const r of db.prepare(`SELECT score, shared_keywords FROM note_similarity_edges`).all()) {
    assert.ok(r.score >= 0 && r.score <= 1, `score out of range ${r.score}`);
    const kw = JSON.parse(r.shared_keywords);
    assert.ok(Array.isArray(kw) && kw.length >= config.minSharedKeywords, `keywords invalid`);
  }
}

// 1. Unit: selectEdgesUnderCap enforces global cap deterministically
{
  const name = "selectEdgesUnderCap enforces global per-note cap";
  try {
    const pairs = [];
    for (let i = 1; i <= 10; i++) {
      const b = `n${String(i).padStart(2, "0")}`;
      pairs.push({ aId: "a", bId: b, score: 1, sharedKeywords: ["x", "y", "z"] });
    }
    const selected = selectEdgesUnderCap(pairs, 6);
    const deg = new Map();
    for (const p of selected) { deg.set(p.aId, (deg.get(p.aId) ?? 0) + 1); deg.set(p.bId, (deg.get(p.bId) ?? 0) + 1); }
    assert.equal(deg.get("a"), 6);
    for (const [id, d] of deg) assert.ok(d <= 6, `${id} has degree ${d}`);
    const selected2 = selectEdgesUnderCap([...pairs].reverse(), 6);
    assert.deepEqual(selected2, selected);
    ok(name);
  } catch (e) { fail(name, e); }
}

// 2. Unit: asymmetric contention is deterministic (audit regression)
{
  const name = "asymmetric cap case is deterministic (audit regression)";
  try {
    const nodes = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m"];
    const pairs = [];
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        pairs.push({ aId: nodes[i], bId: nodes[j], score: 0.5, sharedKeywords: ["k1", "k2", "k3"] });
      }
    }
    const s1 = selectEdgesUnderCap(pairs, 6);
    const s2 = selectEdgesUnderCap([...pairs].reverse(), 6);
    const shuffled = [...pairs];
    for (let i = shuffled.length - 1; i > 0; i--) { const j = (i * 7 + 3) % (i + 1); [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]; }
    const s3 = selectEdgesUnderCap(shuffled, 6);
    assert.deepEqual(s1, s2, "reversed input same result");
    assert.deepEqual(s1, s3, "shuffled input same result");
    const deg = new Map();
    for (const p of s1) { deg.set(p.aId, (deg.get(p.aId) ?? 0) + 1); deg.set(p.bId, (deg.get(p.bId) ?? 0) + 1); }
    for (const [id, d] of deg) assert.ok(d <= 6, `${id} degree ${d}`);
    assert.ok((deg.get("a") ?? 0) >= 1, "node a not starved");
    ok(name);
  } catch (e) { fail(name, e); }
}

// 3. Integration: incremental insert must not leave any note over cap
{
  const name = "incremental insert does not violate per-note cap (audit regression)";
  const db = makeDb();
  try {
    insertNote(db, "hub", "Observatory Log", "astronomy telescope nebula observatory stargazer");
    for (let i = 1; i <= 10; i++) {
      insertNote(db, `sky-${String(i).padStart(2, "0")}`, `Sky Note ${i}`, `astronomy telescope nebula observatory survey${i} refractor${i} spectrograph${i} photometer${i}`);
    }
    let r = ensureSimilarityFresh(db);
    assert.equal(r.refreshed, true);
    assertInvariants(db);
    assert.ok(maxDegree(db) <= 6, `initial maxDeg ${maxDegree(db)}`);

    insertNote(db, "newcomer", "Newcomer", "astronomy telescope nebula observatory stargazer newcomer extra");
    r = ensureSimilarityFresh(db);
    assert.equal(r.refreshed, true);
    assertInvariants(db);
    const deg = degreeMap(db);
    assert.ok((deg.get("hub") ?? 0) <= 6, `hub degree ${deg.get("hub")} exceeds cap`);
    assert.ok(maxDegree(db) <= 6, `maxDeg ${maxDegree(db)} exceeds cap`);
    ok(name);
  } catch (e) { fail(name, e); } finally { db.close(); }
}

// 4. Integration: editing a hub keeps cap
{
  const name = "editing hub keeps per-note cap";
  const db = makeDb();
  try {
    insertNote(db, "hub", "Observatory Log", "astronomy telescope nebula observatory stargazer");
    for (let i = 1; i <= 10; i++) {
      insertNote(db, `sky-${String(i).padStart(2, "0")}`, `Sky Note ${i}`, `astronomy telescope nebula observatory survey${i} refractor${i} spectrograph${i} photometer${i}`);
    }
    ensureSimilarityFresh(db);
    insertNote(db, "newcomer", "Newcomer", "astronomy telescope nebula observatory stargazer newcomer extra");
    ensureSimilarityFresh(db);
    db.prepare(`UPDATE notes SET body=? WHERE id=?`)
      .run("astronomy telescope nebula observatory stargazer edited", "hub");
    const r = ensureSimilarityFresh(db);
    assert.equal(r.refreshed, true);
    assertInvariants(db);
    assert.ok(maxDegree(db) <= 6, `maxDeg after hub edit ${maxDegree(db)}`);
    ok(name);
  } catch (e) { fail(name, e); } finally { db.close(); }
}

// 5. Config change invalidation: maxEdgesPerNote change triggers rebuild
{
  const name = "maxEdgesPerNote config change triggers full rebuild";
  const db = makeDb();
  try {
    insertNote(db, "hub", "Observatory Log", "astronomy telescope nebula observatory stargazer");
    for (let i = 1; i <= 10; i++) {
      insertNote(db, `sky-${String(i).padStart(2, "0")}`, `Sky Note ${i}`, `astronomy telescope nebula observatory survey${i} refractor${i} spectrograph${i} photometer${i}`);
    }
    const r1 = ensureSimilarityFresh(db, { ...SIMILARITY_CONFIG });
    assert.equal(r1.mode, "full");
    assert.ok(maxDegree(db) <= 6);

    const cfg4 = { ...SIMILARITY_CONFIG, maxEdgesPerNote: 4 };
    const r2 = ensureSimilarityFresh(db, cfg4);
    assert.equal(r2.refreshed, true);
    assert.equal(r2.mode, "full");
    assertInvariants(db, cfg4);
    assert.ok(maxDegree(db) <= 4, `maxDeg ${maxDegree(db)} should be <= 4`);
    ok(name);
  } catch (e) { fail(name, e); } finally { db.close(); }
}

// 6. Config change invalidation: DF threshold change triggers rebuild
{
  const name = "minCorpusForDocFrequency config change triggers rebuild";
  const db = makeDb();
  try {
    for (let i = 0; i < 60; i++) {
      insertNote(db, `n${i}`, `Note ${i}`, `common alpha${i} beta${i} gamma${i}`);
    }
    ensureSimilarityFresh(db, { ...SIMILARITY_CONFIG, minCorpusForDocFrequency: 50 });
    const cfgDf5 = { ...SIMILARITY_CONFIG, minCorpusForDocFrequency: 5 };
    const r = ensureSimilarityFresh(db, cfgDf5);
    assert.equal(r.refreshed, true);
    assert.equal(r.mode, "full");
    const generic = JSON.parse(db.prepare(`SELECT value FROM similarity_meta WHERE key='generic_tokens'`).get().value);
    assert.ok(generic.includes("common"), "common should be generic with low DF threshold");
    ok(name);
  } catch (e) { fail(name, e); } finally { db.close(); }
}

// 7. Posting-list staleness: incremental refresh must not leave stale edges
{
  const name = "posting-list boundary does not leave stale edges (audit regression)";
  const db = makeDb();
  try {
    const cfg = { ...SIMILARITY_CONFIG, maxPostingList: 128, minCorpusForDocFrequency: 1000 };
    for (let i = 0; i < 300; i++) {
      insertNote(db, `p${String(i).padStart(3, "0")}`, `P ${i}`, `common unique${i} shared${i % 10} group${i % 10}`);
    }
    const r1 = ensureSimilarityFresh(db, cfg);
    assert.equal(r1.refreshed, true);
    for (let i = 300; i < 315; i++) {
      insertNote(db, `p${String(i).padStart(3, "0")}`, `P ${i}`, `common unique${i} shared${i % 10} group${i % 10}`);
    }
    const r2 = ensureSimilarityFresh(db, cfg);
    assert.equal(r2.refreshed, true);
    assertInvariants(db, cfg);
    const db2 = new DatabaseSync(":memory:");
    db2.exec(`PRAGMA foreign_keys = ON`);
    db2.exec(`
      CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', trashed_at TEXT, pinned INTEGER NOT NULL DEFAULT 0, updated_at TEXT);
      CREATE TABLE note_similarity_state (note_id TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE, fingerprint TEXT NOT NULL, tokens_json TEXT NOT NULL, token_count INTEGER NOT NULL DEFAULT 0, computed_at TEXT NOT NULL);
      CREATE TABLE note_similarity_edges (a_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE, b_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE, score REAL NOT NULL CHECK (score >= 0 AND score <= 1), shared_keywords TEXT NOT NULL DEFAULT '[]', algo TEXT NOT NULL, computed_at TEXT NOT NULL, PRIMARY KEY (a_id, b_id), CHECK (a_id < b_id));
      CREATE TABLE similarity_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
    for (let i = 0; i < 315; i++) {
      db2.prepare(`INSERT INTO notes (id,title,body,trashed_at,updated_at) VALUES (?,?,?,?,?)`)
        .run(`p${String(i).padStart(3, "0")}`, `P ${i}`, `common unique${i} shared${i % 10} group${i % 10}`, null, new Date().toISOString());
    }
    ensureSimilarityFresh(db2, cfg);
    const refEdges = edgeCount(db2);
    assert.equal(edgeCount(db), refEdges, `incremental edges ${edgeCount(db)} must equal full rebuild ${refEdges}`);
    db2.close();
    ok(name);
  } catch (e) { fail(name, e); } finally { db.close(); }
}

// 8. No-op refresh
{
  const name = "no-op refresh does not rewrite when unchanged";
  const db = makeDb();
  try {
    insertNote(db, "a", "Alpha", "alpha beta gamma delta");
    insertNote(db, "b", "Beta", "alpha beta gamma delta");
    const r1 = ensureSimilarityFresh(db);
    assert.equal(r1.refreshed, true);
    const r2 = ensureSimilarityFresh(db);
    assert.equal(r2.refreshed, false);
    assert.equal(r2.mode, "none");
    ok(name);
  } catch (e) { fail(name, e); } finally { db.close(); }
}

// 9. Config fingerprint covers all score/capacity fields
{
  const name = "config fingerprint covers score/capacity fields";
  try {
    const base = similarityConfigFingerprint(SIMILARITY_CONFIG);
    const fields = ["minTokenLength","minTokensPerNote","minSharedKeywords","minScore","maxSharedKeywords","maxEdgesPerNote","minCorpusForDocFrequency","maxDocFrequencyRatio","maxPostingList","algo"];
    for (const f of fields) {
      const cur = SIMILARITY_CONFIG[f];
      const mutated = { ...SIMILARITY_CONFIG, [f]: typeof cur === "string" ? cur + "-x" : cur + 1 };
      assert.notEqual(similarityConfigFingerprint(mutated), base, `fingerprint must change when ${f} changes`);
    }
    ok(name);
  } catch (e) { fail(name, e); }
}

// 10. Tokenizer config change must re-tokenize existing notes (audit regression)
{
  const name = "tokenizer config change re-tokenizes existing notes (no stale short tokens)";
  const db = makeDb();
  try {
    const bodies = [
      "ai ml go quantum computing research laboratory",
      "ai ml go quantum computing research method",
      "ai ml go quantum computing research theory",
      "ai ml go quantum computing research practice",
    ];
    bodies.forEach((body, i) => insertNote(db, `t${i + 1}`, `T ${i + 1}`, body));

    const r1 = ensureSimilarityFresh(db);
    assert.equal(r1.mode, "full");
    const before = db.prepare(`SELECT tokens_json FROM note_similarity_state`).all()
      .flatMap((row) => JSON.parse(row.tokens_json));
    assert.ok(before.some((t) => [...t].length < 3), "baseline should contain 2-char tokens");

    const cfg3 = { ...SIMILARITY_CONFIG, minTokenLength: 3 };
    const r2 = ensureSimilarityFresh(db, cfg3);
    assert.equal(r2.refreshed, true);
    assert.equal(r2.mode, "full");
    assert.equal(r2.staleNotes, bodies.length, "every live note must be re-tokenized on tokenizer change");

    const after = db.prepare(`SELECT note_id, tokens_json FROM note_similarity_state`).all()
      .flatMap((row) => JSON.parse(row.tokens_json));
    const offenders = after.filter((t) => [...t].length < cfg3.minTokenLength);
    assert.deepEqual(offenders, [], `persisted tokens violate minTokenLength: ${JSON.stringify(offenders)}`);
    assert.ok(!after.includes("ai") && !after.includes("go"), "2-char tokens must be dropped");

    const storedTok = db.prepare(`SELECT value FROM similarity_meta WHERE key='tokenizer_fingerprint'`).get();
    assert.equal(storedTok?.value, similarityTokenizerFingerprint(cfg3));

    // Explicit guarantee: losing only the tokenizer meta row still forces
    // re-tokenization even though config_fingerprint continues to match.
    db.prepare(`DELETE FROM similarity_meta WHERE key='tokenizer_fingerprint'`).run();
    const r3 = ensureSimilarityFresh(db, cfg3);
    assert.equal(r3.mode, "full");
    assert.equal(r3.staleNotes, bodies.length, "tokenizer meta loss must re-tokenize, not trust cached tokens");

    const r4 = ensureSimilarityFresh(db, cfg3);
    assert.equal(r4.mode, "none");

    // Parity with a database built directly under the new tokenizer config.
    const fresh = makeDb();
    try {
      bodies.forEach((body, i) => insertNote(fresh, `t${i + 1}`, `T ${i + 1}`, body));
      ensureSimilarityFresh(fresh, cfg3);
      assert.equal(edgeCount(db), edgeCount(fresh), "re-tokenized edges must match a fresh build");
      assert.equal(maxDegree(db), maxDegree(fresh), "re-tokenized degrees must match a fresh build");
    } finally { fresh.close(); }
    ok(name);
  } catch (e) { fail(name, e); } finally { db.close(); }
}

console.log("\nSIMILARITY M1.1 REMEDIATION TESTS: PASS");
