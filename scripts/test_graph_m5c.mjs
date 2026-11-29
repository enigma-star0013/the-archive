#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";

const root = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "archive-graph-"));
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
  while (Date.now() - start < timeoutMs) { try { if ((await fetch(url)).ok) return; } catch {} await sleep(150); }
  throw new Error(`timeout ${url}`);
}
function j(method, url, body) {
  const init = { method, headers: {} };
  if (body !== undefined) { init.headers["content-type"] = "application/json"; init.body = JSON.stringify(body); }
  return fetch(url, init).then(async (res) => ({ status: res.status, body: await res.json().catch(() => null) }));
}
function assert(cond, msg) { if (!cond) throw new Error(`FAIL: ${msg}`); }
function uid(prefix = "n") { return `${prefix}-${crypto.randomUUID()}`; }

async function main() {
  await run(process.execPath, ["scripts/migrate.cjs"], { ARCHIVE_DB_PATH: dbPath, ARCHIVE_MEDIA_DIR: mediaDir });
  const port = 33129;
  const server = spawn(process.execPath, ["--experimental-strip-types", "server/src/index.ts"], {
    cwd: root, env: { ...process.env, PORT: String(port), ARCHIVE_DB_PATH: dbPath, ARCHIVE_MEDIA_DIR: mediaDir }, stdio: "inherit",
  });
  const killServer = () => { try { if (process.platform === "win32") spawn("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" }); else server.kill("SIGTERM"); } catch {} };
  try {
    await waitFor(`http://127.0.0.1:${port}/api/health`);
    const base = `http://127.0.0.1:${port}`;
    const db = new DatabaseSync(dbPath);

    // 1) Basic graph: resolved wikilink, unresolved wikilink, typed relation, book-note, trashed target.
    let r = await j("POST", `${base}/api/notes`, { title: "Alpha", body: "See [[Beta]] and [[Missing Ghost]]" });
    assert(r.status === 201, "alpha create"); const alpha = r.body.note;
    r = await j("POST", `${base}/api/notes`, { title: "Beta", body: "back" });
    assert(r.status === 201, "beta create"); const beta = r.body.note;
    r = await j("POST", `${base}/api/notes`, { title: "Gamma", body: "typed endpoint" });
    assert(r.status === 201, "gamma create"); const gamma = r.body.note;
    r = await j("POST", `${base}/api/notes`, { title: "Trash Target", body: "to be trashed" });
    assert(r.status === 201, "trash target"); const trashed = r.body.note;
    r = await j("POST", `${base}/api/notes`, { title: "Link To Trash", body: "See [[Trash Target]]" });
    assert(r.status === 201, "link to trash"); const linkToTrash = r.body.note;
    // trash the target so its wikilink becomes unresolved in projection
    r = await j("DELETE", `${base}/api/notes/${trashed.id}`);
    assert(r.status === 200, "trash target delete");

    const now = new Date().toISOString();
    db.prepare(`INSERT INTO books(id,title,author,status,created_at,updated_at) VALUES (?,?,?,?,?,?)`).run("book-1", "Graph Book", "Author", "reading", now, now);
    db.prepare(`INSERT INTO note_relations(id,source_id,target_id,kind,created_at) VALUES (?,?,?,?,?)`).run("rel-1", alpha.id, gamma.id, "supports", now);
    db.prepare(`INSERT INTO book_notes(note_id,book_id) VALUES (?,?)`).run(beta.id, "book-1");
    // external links table must remain untouched
    const extBefore = db.prepare(`SELECT count(*) n FROM links`).get().n;

    r = await j("GET", `${base}/api/graph`);
    assert(r.status === 200, "graph 200");
    const g = r.body;
    assert(g && Array.isArray(g.nodes) && Array.isArray(g.edges), "graph shape");
    assert(g.truncation && g.truncation.maxNodes === 1500, "maxNodes");
    assert(g.truncation.complete === true && g.truncation.truncated === false, "small graph complete");

    let nmap = new Map(g.nodes.map((n) => [n.id, n]));
    let emap = new Map(g.edges.map((e) => [e.id, e]));
    assert(nmap.has(`note:${alpha.id}`) && nmap.has(`note:${beta.id}`) && nmap.has(`note:${gamma.id}`) && nmap.has(`note:${linkToTrash.id}`), "live note nodes incl connected");
    assert(!nmap.has(`note:${trashed.id}`), "trashed note excluded");
    assert(nmap.has(`book:book-1`) && nmap.get(`book:book-1`).type === "book", "book node");
    // unresolved wikilink target "Missing Ghost"
    const unresolved = g.nodes.find((n) => n.type === "unresolved" && /missing ghost/i.test(String(n.label || n.rawTarget || "")));
    assert(unresolved, "unresolved node present");
    assert(unresolved.unresolved === true && unresolved.noteId == null && unresolved.rawTarget && unresolved.targetNorm, "unresolved semantics fields");
    // trashed target link became unresolved
    const trashedUnres = g.nodes.find((n) => n.type === "unresolved" && /trash target/i.test(String(n.label || n.rawTarget || "")));
    assert(trashedUnres, "trashed target becomes unresolved node");

    const wikiResolved = g.edges.find((e) => e.type === "wikilink" && e.source === `note:${alpha.id}` && e.target === `note:${beta.id}`);
    assert(wikiResolved && wikiResolved.directed === false && wikiResolved.rowId.startsWith("note_link:"), "resolved wikilink edge");
    const wikiUnres = g.edges.find((e) => e.type === "wikilink" && e.source === `note:${alpha.id}` && e.unresolved === true);
    assert(wikiUnres && wikiUnres.target === unresolved.id, "unresolved wikilink edge target");
    const typed = g.edges.find((e) => e.type === "typed" && e.rowId === "note_relation:rel-1");
    assert(typed && typed.directed === true && typed.relationKind === "supports" && typed.source === `note:${alpha.id}` && typed.target === `note:${gamma.id}`, "typed edge");
    const bn2 = g.edges.find((e) => e.type === "book_note" && e.source === `note:${beta.id}` && e.target === `book:book-1`);
    assert(bn2 && bn2.rowId === `book_note:${beta.id}:book-1` && (bn2.bidirectional === true || bn2.directed === false), "book-note edge");
    for (const e of g.edges) assert(nmap.has(e.source) && nmap.has(e.target), `edge endpoints represented ${e.id}`);

    const extAfter = db.prepare(`SELECT count(*) n FROM links`).get().n;
    assert(extAfter === extBefore, "external links table untouched");

    // 1b) Isolated notes: all live non-trashed notes appear (no fabricated edges).
    r = await j("POST", `${base}/api/notes`, { title: "Isolated Solo", body: "no links here" });
    assert(r.status === 201, "isolated create"); const isolated = r.body.note;
    r = await j("POST", `${base}/api/notes`, { title: "Isolated Second", body: "" });
    assert(r.status === 201, "isolated2 create"); const isolated2 = r.body.note;
    r = await j("POST", `${base}/api/notes`, { title: "Isolated Third UniqueLabelXYZ", body: "" });
    assert(r.status === 201, "isolated3 create"); const isolated3 = r.body.note;
    r = await j("GET", `${base}/api/graph`);
    assert(r.status === 200, "graph with isolated");
    const gi = r.body;
    nmap = new Map(gi.nodes.map((n) => [n.id, n]));
    for (const iso of [isolated, isolated2, isolated3]) {
      const node = nmap.get(`note:${iso.id}`);
      assert(node && node.type === "note" && node.label.includes("Isolated"), `isolated node present ${iso.id}`);
      assert(!gi.edges.some((e) => e.source === node.id || e.target === node.id), `isolated has no fabricated edges ${iso.id}`);
    }
    // API returns isolated nodes so frontend search/list (client-side over returned nodes) includes them.
    assert(gi.nodes.some((n) => n.noteId === isolated3.id && /UniqueLabelXYZ/i.test(n.label)), "isolated searchable label present in projection");
    assert(gi.truncation.complete === true && gi.truncation.truncated === false, "small graph still complete with isolated notes");
    // totalEligible = live notes + participating book + participating unresolved
    const liveCount = db.prepare(`SELECT count(*) n FROM notes WHERE trashed_at IS NULL`).get().n;
    const expectedEligible = liveCount + 1 /*book*/ + 2 /*unresolved targets in fixture*/;
    assert(gi.truncation.totalEligibleNodes === expectedEligible, `totalEligible includes all live notes: got ${gi.truncation.totalEligibleNodes} expected ${expectedEligible}`);
    assert(gi.truncation.returnedNodes === gi.nodes.length && gi.truncation.omittedNodes === 0, "complete truncation metadata");

    // 2) Focus behavior: prioritize focus + direct neighborhood; isolated focus has no fabricated neighborhood.
    r = await j("GET", `${base}/api/graph?focusNoteId=${encodeURIComponent(alpha.id)}`);
    assert(r.status === 200 && r.body.focusNoteId === alpha.id, "focus applied");
    assert(r.body.truncation.selection.focusApplied === true, "focus metadata");
    let fids = new Set(r.body.nodes.map((n) => n.id));
    assert(fids.has(`note:${alpha.id}`), "focus node included");
    assert(fids.has(`note:${beta.id}`) && fids.has(`note:${gamma.id}`), "direct neighbors included");
    assert(r.body.nodes.some((n) => n.type === "unresolved" && /missing ghost/i.test(String(n.rawTarget || ""))), "unresolved neighbor included");
    r = await j("GET", `${base}/api/graph?focusNoteId=${encodeURIComponent(isolated.id)}`);
    assert(r.status === 200 && r.body.focusNoteId === isolated.id, "isolated focus applied");
    fids = new Set(r.body.nodes.map((n) => n.id));
    assert(fids.has(`note:${isolated.id}`), "isolated focus node included");
    assert(!r.body.edges.some((e) => e.source === `note:${isolated.id}` || e.target === `note:${isolated.id}`), "isolated focus has no edges");

    // 3) /api/connections unchanged (contract sanity)
    r = await j("GET", `${base}/api/connections?type=typed&noteId=${encodeURIComponent(alpha.id)}`);
    assert(r.status === 200 && r.body.total >= 1 && r.body.items.some((i) => i.rowId === "note_relation:rel-1"), "connections contract intact");

    // 4) Deterministic capping >1500 with stable selection/fill order. All live notes are eligible,
    // including isolated notes (no fabricated edges). Isolated notes must participate in deterministic selection.
    const extraHub = uid("hub");
    const now2 = new Date().toISOString();
    db.prepare(`INSERT INTO notes(id,title,excerpt,body,status,pinned,slug,created_at,updated_at,version,word_count) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .run(extraHub, "Hub Extra", "", "", "active", 0, extraHub, now2, "2020-01-01T00:00:00.000Z", 1, 0);
    let occ = 1;
    const pinnedIds = [];
    for (let i = 0; i < 1545; i++) {
      const id = `cap-n-${String(i).padStart(4, "0")}`;
      const pinned = i < 5 ? 1 : 0;
      const updated = i >= 5 && i < 20 ? `2026-05-${String(10 + (i - 5)).padStart(2,"0")}T00:00:00.000Z` : `2020-01-${String((i % 28) + 1).padStart(2,"0")}T00:00:00.000Z`;
      db.prepare(`INSERT INTO notes(id,title,excerpt,body,status,pinned,slug,created_at,updated_at,version,word_count) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
        .run(id, `Cap ${i}`, "", "", "active", pinned, id, now2, updated, 1, 0);
      db.prepare(`INSERT OR IGNORE INTO note_links(source_id,occurrence,raw_target,target_norm,target_note_id) VALUES (?,?,?,?,?)`)
        .run(extraHub, occ++, `Cap ${i}`, `cap ${i}`, id);
      if (pinned) pinnedIds.push(`note:${id}`);
    }
    // Explicit isolated notes (no edges) that push/participate in eligibility.
    const isoPinned = "cap-iso-pinned";
    const isoOld = "cap-iso-old";
    db.prepare(`INSERT INTO notes(id,title,excerpt,body,status,pinned,slug,created_at,updated_at,version,word_count) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .run(isoPinned, "Cap Isolated Pinned", "", "no edges", "active", 1, isoPinned, now2, "2026-07-01T00:00:00.000Z", 1, 0);
    db.prepare(`INSERT INTO notes(id,title,excerpt,body,status,pinned,slug,created_at,updated_at,version,word_count) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .run(isoOld, "Cap Isolated Old", "", "no edges", "active", 0, isoOld, now2, "2019-01-01T00:00:00.000Z", 1, 0);
    // Participating unresolved/book candidates
    db.prepare(`INSERT INTO books(id,title,author,status,created_at,updated_at) VALUES (?,?,?,?,?,?)`).run("book-cap", "Cap Book", "Cap Author", "reading", now2, "2026-06-01T00:00:00.000Z");
    db.prepare(`INSERT INTO book_notes(note_id,book_id) VALUES (?,?)`).run("cap-n-0001", "book-cap");
    db.prepare(`INSERT OR IGNORE INTO note_links(source_id,occurrence,raw_target,target_norm,target_note_id) VALUES (?,?,?,?,?)`)
      .run("cap-n-0002", 1, "Cap Unresolved", "cap unresolved", null);

    // Without focus, large eligible set should truncate.
    r = await j("GET", `${base}/api/graph`);
    assert(r.status === 200, "capped graph 200");
    const cg = r.body;
    assert(cg.truncation.truncated === true, "truncated flag");
    assert(cg.truncation.complete === false, "not complete when capped");
    assert(cg.nodes.length <= 1500, "nodes <= 1500");
    assert(cg.truncation.totalEligibleNodes > 1500, "total eligible > 1500");
    assert(cg.truncation.returnedNodes === cg.nodes.length, "returnedNodes matches");
    assert(cg.truncation.omittedNodes === cg.truncation.totalEligibleNodes - cg.truncation.returnedNodes, "omitted count");
    for (const e of cg.edges) assert(cg.nodes.some(n => n.id === e.source) && cg.nodes.some(n => n.id === e.target), "capped edge endpoints represented");
    // Determinism: call again
    const r2 = await j("GET", `${base}/api/graph`);
    assert(JSON.stringify(r2.body.nodes.map(n=>n.id)) === JSON.stringify(cg.nodes.map(n=>n.id)), "deterministic node set/order");
    assert(JSON.stringify(r2.body.edges.map(e=>e.id)) === JSON.stringify(cg.edges.map(e=>e.id)), "deterministic edge set/order");
    // Pinned notes (including isolated pinned) participate in deterministic fill.
    for (const pid of pinnedIds) assert(cg.nodes.some(n => n.id === pid), `pinned included ${pid}`);
    assert(cg.nodes.some(n => n.id === `note:${isoPinned}`), "pinned isolated note included deterministically");
    const isoPinnedNode = cg.nodes.find(n => n.id === `note:${isoPinned}`);
    assert(isoPinnedNode && !cg.edges.some(e => e.source === isoPinnedNode.id || e.target === isoPinnedNode.id), "included isolated note has no fabricated edges");
    // isolated old note may be omitted when capped (deterministic by fill order/updated_at); metadata must be correct either way.
    assert(cg.truncation.totalEligibleNodes === db.prepare(`SELECT count(*) n FROM notes WHERE trashed_at IS NULL`).get().n + 2 /*books book-1,book-cap*/ + 3 /*distinct unresolved target_norms in fixture*/, `totalEligible reflects all live notes + participating books/unresolved: ${cg.truncation.totalEligibleNodes}`);

    // With focus, focus + neighborhood must be present.
    r = await j("GET", `${base}/api/graph?focusNoteId=${encodeURIComponent(extraHub)}`);
    assert(r.status === 200 && r.body.truncation.selection.focusApplied === true, "focus on hub");
    const hid = new Set(r.body.nodes.map(n => n.id));
    assert(hid.has(`note:${extraHub}`), "hub focus present");
    // direct neighborhood includes cap-n nodes linked from hub (sample check)
    assert(hid.has("note:cap-n-0000") && hid.has("note:cap-n-0100"), "hub neighborhood sample present");
    assert(r.body.nodes.length <= 1500, "focused capped <=1500");

    // 5) DB integrity preserved
    const integ = db.prepare("PRAGMA integrity_check").get();
    assert(integ.integrity_check === "ok", `integrity ${JSON.stringify(integ)}`);

    console.log("test_graph_m5c: ok", {
      nodes: g.nodes.length, edges: g.edges.length,
      cappedNodes: cg.nodes.length, cappedTotal: cg.truncation.totalEligibleNodes,
      externalLinksUntouched: extAfter === extBefore,
    });
  } finally {
    killServer();
    await sleep(300);
  }
}

main().catch((e) => { console.error(e.stack || e); process.exit(1); });
