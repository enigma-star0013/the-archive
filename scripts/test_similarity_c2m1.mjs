#!/usr/bin/env node
// Constellation 2.0 / M1 — content-similarity integration tests (isolated DB + live API).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";

const root = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "archive-sim-"));
const dbPath = path.join(tmp, "archive.db");
const mediaDir = path.join(tmp, "media");
fs.mkdirSync(mediaDir, { recursive: true });

function run(cmd, args, env = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: root, env: { ...process.env, ...env }, stdio: "inherit" });
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}`))));
  });
}
async function waitFor(url, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try { if ((await fetch(url)).ok) return; } catch {}
    await sleep(150);
  }
  throw new Error(`timeout ${url}`);
}
function j(method, url, body) {
  const init = { method, headers: {} };
  if (body !== undefined) { init.headers["content-type"] = "application/json"; init.body = JSON.stringify(body); }
  return fetch(url, init).then(async (res) => ({ status: res.status, body: await res.json().catch(() => null) }));
}
function assert(cond, msg) { if (!cond) throw new Error(`FAIL: ${msg}`); }
function pairKey(a, b) { return a < b ? `${a}:${b}` : `${b}:${a}`; }
function simEdge(graph, aId, bId) {
  const key = pairKey(aId, bId);
  return graph.edges.find((e) => e.type === "similarity" && pairKey(e.source.replace("note:", ""), e.target.replace("note:", "")) === key);
}
function simEdgesFor(graph, noteId) {
  return graph.edges.filter((e) => e.type === "similarity" && (e.source === `note:${noteId}` || e.target === `note:${noteId}`));
}

async function main() {
  await run(process.execPath, ["scripts/migrate.cjs"], { ARCHIVE_DB_PATH: dbPath, ARCHIVE_MEDIA_DIR: mediaDir });
  const port = 33141;
  const server = spawn(process.execPath, ["--experimental-strip-types", "server/src/index.ts"], {
    cwd: root, env: { ...process.env, PORT: String(port), ARCHIVE_DB_PATH: dbPath, ARCHIVE_MEDIA_DIR: mediaDir }, stdio: "inherit",
  });
  const killServer = () => { try { if (process.platform === "win32") spawn("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" }); else server.kill("SIGTERM"); } catch {} };
  const db = new DatabaseSync(dbPath);

  try {
    await waitFor(`http://127.0.0.1:${port}/api/health`);
    const base = `http://127.0.0.1:${port}`;
    const create = async (title, body) => {
      const r = await j("POST", `${base}/api/notes`, { title, body });
      assert(r.status === 201, `create "${title}": ${r.status} ${JSON.stringify(r.body)}`);
      return r.body.note;
    };
    const patch = async (note, data) => {
      const r = await j("PATCH", `${base}/api/notes/${note.id}`, { ...data, expectedVersion: note.version });
      assert(r.status === 200, `patch "${note.title}": ${r.status} ${JSON.stringify(r.body)}`);
      return r.body.note;
    };
    const getGraph = async () => {
      const t0 = Date.now();
      const r = await j("GET", `${base}/api/graph`);
      assert(r.status === 200, `graph ${r.status} ${JSON.stringify(r.body)}`);
      return { graph: r.body, ms: Date.now() - t0 };
    };

    // ---- fixtures -----------------------------------------------------------------
    const alchemy1 = await create("Alchemy Archive", "Solve et coagula: mercury, sulphur, salt; the philosopher's stone in hermetic alchemy.");
    const alchemy2 = await create("Alchemy Archive Copy", "SOLVE ET COAGULA — Mercury, Sulphur, Salt! The philosopher's stone in hermetic alchemy.");
    const photo1 = await create("Photonic Computing", "Photons interfere in waveguides; superposition and entanglement enable photonic computing experiments.");
    const photo2 = await create("Entanglement Laboratory", "Laboratory experiments on entanglement and superposition using photons in optical waveguides.");
    const ren1 = await create("Renaissance Painting", "Giotto fresco cycles, Florentine patronage, tempera panels, and perspective treatises.");
    const ren2 = await create("Renaissance Painting Methods", "Marine biology surveys coral reefs, plankton sampling, salinity gradients, tidal currents.");
    const case1 = await create("Case Study North", "Alpha Beta Gamma Delta");
    const case2 = await create("Casing Lower", "alpha beta gamma delta");
    const punct1 = await create("Punct One", "alpha, beta; gamma — delta.");
    const punct2 = await create("Punct Two", "alpha beta gamma delta");
    const stop1 = await create("Q1", "the of and to in a is are was were be been being");
    const stop2 = await create("Q2", "of the and to in is are was were be");
    const short1 = await create("XY", "zz");
    const short2 = await create("ZZ", "xy");
    const urdu1 = await create("اردو نوٹ", "محبت دوستی کتاب زبان");
    const urdu2 = await create("دوسرا نوٹ", "کتاب زبان محبت دوستی");
    const alef1 = await create("آسمان رات", "ستارے روشنی");
    const alef2 = await create("اسمان رات", "ستارے روشنی");
    const zwnj1 = await create("زبان نوٹ", "کتاب\u200Cخانہ میں کتابیں");
    const zwnj2 = await create("زبان دوسرا", "کتابخانہ میں کتابیں");
    const edit1 = await create("Edit Me", "photosynthesis chlorophyll chloroplast pigments");
    const edit2 = await create("Botany Notebook", "chloroplast photosynthesis chlorophyll pigments");
    const linkHost = await create("Link Host", "See [[Entanglement Laboratory]]; photons and waveguides in superposition experiments.");
    const hub = await create("Observatory Log", "astronomy telescope nebula observatory stargazer");
    const skies = [];
    // Each sky note shares the hub's four keywords but is deliberately more distinct
    // from its siblings, so the hub is the strongest neighbour for every sky.
    for (let i = 1; i <= 10; i++) skies.push(await create(`Sky Note ${i}`, `astronomy telescope nebula observatory survey${i} refractor${i} spectrograph${i} photometer${i}`));
    const isolated = await create("Isolated Final", "uniquequux flibbertigibbet");
    const del1 = await create("Basalt Field", "volcanic basalt obsidian pumice lava");
    const del2 = await create("Glass Rock", "obsidian basalt volcanic pumice lava");

    // Explicit relationships seeded through their real tables (no CRUD API exists).
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO books (id,title,author,status,created_at,updated_at) VALUES (?,?,?,?,?,?)`).run("book-sim", "Similarity Book", "Author", "reading", now, now);
    db.prepare(`INSERT INTO note_relations (id,source_id,target_id,kind,created_at) VALUES (?,?,?,?,?)`).run("rel-sim", alchemy1.id, photo1.id, "supports", now);
    db.prepare(`INSERT INTO book_notes (note_id,book_id) VALUES (?,?)`).run(alchemy1.id, "book-sim");

    // ---- first projection: full build --------------------------------------------
    const first = await getGraph();
    const g = first.graph;
    console.log(`full similarity build: ${first.ms} ms, nodes=${g.nodes.length}, edges=${g.edges.length}`);
    assert(g.truncation.complete === true, "projection complete for small archive");
    assert(first.ms < 5000, `full build within budget (${first.ms} ms)`);

    // 1) identical meaningful content
    const alchemyEdge = simEdge(g, alchemy1.id, alchemy2.id);
    assert(alchemyEdge, "identical meaningful content connects");
    assert(Math.abs(alchemyEdge.score - 1) < 1e-9, `identical content scores 1.0 (${alchemyEdge.score})`);
    assert(alchemyEdge.directed === false && alchemyEdge.bidirectional === true, "similarity edges are undirected");
    assert(alchemyEdge.sourceRow.table === "note_similarity_edges", "similarity sourceRow identity");
    assert(Array.isArray(alchemyEdge.sharedKeywords) && alchemyEdge.sharedKeywords.includes("mercury"), "shared keywords explain the edge");
    assert(alchemyEdge.algorithm === "shared-token-overlap-v1", "algorithm recorded");
    console.log("1 identical content: OK");

    // 2) shared keywords, different titles
    const photoEdge = simEdge(g, photo1.id, photo2.id);
    assert(photoEdge, "shared keywords connect different titles");
    for (const kw of ["entanglement", "superposition", "photons"]) assert(photoEdge.sharedKeywords.includes(kw), `keyword ${kw} present`);
    console.log("2 shared keywords across titles: OK");

    // 3) similar titles, unrelated bodies
    assert(!simEdge(g, ren1.id, ren2.id), "similar titles with unrelated bodies stay disconnected");
    console.log("3 similar titles/unrelated bodies: OK");

    // 4/5) casing and punctuation
    assert(simEdge(g, case1.id, case2.id), "casing differences still connect");
    assert(simEdge(g, punct1.id, punct2.id), "punctuation differences still connect");
    console.log("4/5 casing + punctuation: OK");

    // 6) stop-word-only matches
    for (const note of [stop1, stop2]) {
      assert(!simEdgesFor(g, note.id).length, `stop-word-only note has no edges (${note.title})`);
      const state = db.prepare(`SELECT tokens_json FROM note_similarity_state WHERE note_id=?`).get(note.id);
      const tokens = JSON.parse(state.tokens_json);
      assert(!tokens.some((t) => ["the", "of", "and", "to", "in", "is", "are", "was", "were", "be"].includes(t)), `stop words not indexed for ${note.title}`);
    }
    console.log("6 stop-word-only matches: OK");

    // 7) very short notes
    assert(!simEdgesFor(g, short1.id).length && !simEdgesFor(g, short2.id).length, "very short notes stay disconnected");
    console.log("7 very short notes: OK");

    // 8) multilingual + approved Urdu normalization
    assert(simEdge(g, urdu1.id, urdu2.id), "Urdu notes with shared keywords connect");
    assert(simEdge(g, alef1.id, alef2.id), "Arabic alef variants normalize via approved rule");
    assert(simEdge(g, zwnj1.id, zwnj2.id), "ZWNJ normalization applies (approved rule)");
    console.log("8 multilingual/Urdu: OK");

    // 9) duplicate prevention / stable identity
    const edgeIds = g.edges.map((e) => e.id);
    assert(new Set(edgeIds).size === edgeIds.length, "edge ids are unique");
    for (const e of g.edges.filter((e) => e.type === "similarity")) {
      assert(e.source !== e.target, "no self-links");
      assert(e.id === `similarity:${e.source.replace("note:", "")}:${e.target.replace("note:", "")}`, `stable edge id ${e.id}`);
    }
    const dupKey = pairKey(alchemy1.id, alchemy2.id).split(":");
    const dupCount = db.prepare(`SELECT COUNT(*) AS n FROM note_similarity_edges WHERE a_id=? AND b_id=?`).get(dupKey[0], dupKey[1]).n;
    assert(dupCount === 1, `exactly one row per unordered pair (got ${dupCount})`);
    assert(db.prepare(`SELECT COUNT(*) AS n FROM note_similarity_edges WHERE a_id >= b_id`).get().n === 0, "canonical a<b ordering enforced");
    console.log("9 duplicate prevention/stable identity: OK");

    // 10) existing explicit relationships preserved + distinguishability
    const wiki = g.edges.find((e) => e.type === "wikilink" && e.source === `note:${linkHost.id}` && e.target === `note:${photo2.id}`);
    assert(wiki, "existing wikilink preserved");
    assert(simEdge(g, linkHost.id, photo2.id), "similarity edge coexists with the wikilink");
    assert(g.edges.some((e) => e.type === "typed" && e.rowId === "note_relation:rel-sim"), "typed relation preserved");
    assert(g.edges.some((e) => e.type === "book_note" && e.source === `note:${alchemy1.id}` && e.target === "book:book-sim"), "book-note association preserved");
    assert(g.nodes.some((n) => n.type === "book" && n.id === "book:book-sim"), "book node preserved");
    console.log("10 explicit relationships + edge-type distinction: OK");

    // 11) archived notes keep participating (existing graph semantics: archived !== trashed)
    const archived = await patch(photo2, { archived: true });
    let after = (await getGraph()).graph;
    assert(simEdge(after, photo1.id, archived.id), "archived note keeps similarity edges");
    console.log("11 archive lifecycle: OK");

    // 12) trash excludes, restore rebuilds
    assert((await j("DELETE", `${base}/api/notes/${photo2.id}`)).status === 200, "trash photo2");
    after = (await getGraph()).graph;
    assert(!after.nodes.some((n) => n.id === `note:${photo2.id}`), "trashed note node excluded");
    assert(!simEdgesFor(after, photo2.id).length, "trashed note has no similarity edges in projection");
    assert(db.prepare(`SELECT COUNT(*) AS n FROM note_similarity_edges WHERE a_id=? OR b_id=?`).get(photo2.id, photo2.id).n === 0, "no persisted edges reference a trashed note");
    assert(db.prepare(`SELECT COUNT(*) AS n FROM note_similarity_state WHERE note_id=?`).get(photo2.id).n === 0, "trashed note state removed");
    const restored = await j("POST", `${base}/api/trash/${photo2.id}/restore`);
    assert(restored.status === 200, `restore photo2 ${restored.status}`);
    after = (await getGraph()).graph;
    assert(after.nodes.some((n) => n.id === `note:${photo2.id}`), "restored note node present");
    assert(simEdge(after, photo1.id, photo2.id), "restored note reconnects by similarity");
    console.log("12 trash/restore lifecycle: OK");

    // 13) edit refresh (incremental)
    assert(simEdge(after, edit1.id, edit2.id), "related notes connect before edit");
    const edited = await patch(edit1, { body: "volcanic basalt obsidian pumice lava" });
    const incremental = await getGraph();
    console.log(`incremental refresh after one edit: ${incremental.ms} ms`);
    assert(!simEdge(incremental.graph, edited.id, edit2.id), "edited note loses stale similarity edge");
    assert(incremental.ms < 2000, `incremental refresh within budget (${incremental.ms} ms)`);
    const reverted = await patch(edited, { body: "photosynthesis chlorophyll chloroplast pigments" });
    after = (await getGraph()).graph;
    assert(simEdge(after, reverted.id, edit2.id), "reverted note regains similarity edge");
    // title change invalidates the fingerprint and keeps relationships fresh
    const renamed = await patch(edit2, { title: "Botany Notebook Revised" });
    after = (await getGraph()).graph;
    assert(after.nodes.some((n) => n.id === `note:${renamed.id}` && n.label === "Botany Notebook Revised"), "renamed node label updated");
    assert(simEdge(after, reverted.id, renamed.id), "title change keeps content similarity");
    console.log("13 edit/title refresh: OK");

    // 14) permanent delete leaves nothing behind
    after = (await getGraph()).graph;
    assert(simEdge(after, del1.id, del2.id), "delete fixture connected");
    assert((await j("DELETE", `${base}/api/notes/${del1.id}`)).status === 200, "trash delete fixture");
    assert((await j("DELETE", `${base}/api/trash/${del1.id}`)).status === 200, "permanently delete fixture");
    after = (await getGraph()).graph;
    assert(!after.nodes.some((n) => n.id === `note:${del1.id}`), "deleted node gone");
    assert(db.prepare(`SELECT COUNT(*) AS n FROM note_similarity_edges WHERE a_id=? OR b_id=?`).get(del1.id, del1.id).n === 0, "deleted note leaves no edges");
    assert(db.prepare(`SELECT COUNT(*) AS n FROM note_similarity_state WHERE note_id=?`).get(del1.id).n === 0, "deleted note leaves no state");
    console.log("14 permanent deletion: OK");

    // 15) bounded per-note degree
    const hubEdges = simEdgesFor(after, hub.id);
    assert(hubEdges.length === 6, `per-note edge cap applies to hub (got ${hubEdges.length})`);
    for (const sky of skies) assert(simEdgesFor(after, sky.id).length <= 6, "per-note edge cap holds for every note");
    console.log("15 per-note edge cap: OK");

    // 16) unrelated/isolated notes remain disconnected
    assert(!simEdgesFor(after, isolated.id).length, "isolated note has no similarity edges");
    console.log("16 isolated notes: OK");

    // 17) read is a no-op when nothing changed
    const stable = await getGraph();
    assert(!stable.graph.edges.some((e) => e.type === "similarity" && !after.edges.some((x) => x.id === e.id)), "projection stable across reads");
    console.log(`no-op refresh: ${stable.ms} ms`);

    // ---- DB integrity -------------------------------------------------------------
    assert(db.prepare("PRAGMA integrity_check").get().integrity_check === "ok", "integrity_check ok");
    assert(db.prepare("PRAGMA foreign_key_check").all().length === 0, "foreign_key_check clean");
    const simCount = db.prepare(`SELECT COUNT(*) AS n FROM note_similarity_edges`).get().n;
    const graphSimCount = after.edges.filter((e) => e.type === "similarity").length;
    assert(simCount === graphSimCount, `persisted edges == projected edges (${simCount} vs ${graphSimCount})`);
    console.log(`similarity rows=${simCount}, nodes=${after.nodes.length}, edges=${after.edges.length}`);

    // every persisted edge is explainable
    for (const row of db.prepare(`SELECT shared_keywords, score FROM note_similarity_edges`).all()) {
      const keywords = JSON.parse(row.shared_keywords);
      assert(Array.isArray(keywords) && keywords.length >= 2, "every edge has shared keywords");
      assert(row.score >= 0.3 && row.score <= 1, `score in bounds (${row.score})`);
    }

    console.log("\nSIMILARITY C2-M1 INTEGRATION TEST: PASS");
  } finally {
    try { db.close(); } catch {}
    killServer();
    await sleep(300);
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
}

main().catch((e) => { console.error(e?.stack || e); process.exit(1); });
