#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";

const root = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "archive-conn-"));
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
async function waitFor(url, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) { try { if ((await fetch(url)).ok) return; } catch {} await sleep(200); }
  throw new Error(`timeout ${url}`);
}
function j(method, url, body) {
  const init = { method, headers: {} };
  if (body !== undefined) { init.headers["content-type"] = "application/json"; init.body = JSON.stringify(body); }
  return fetch(url, init).then(async (res) => ({ status: res.status, body: await res.json().catch(() => null) }));
}
function assert(cond, msg) { if (!cond) throw new Error(`FAIL: ${msg}`); }

async function main() {
  await run(process.execPath, ["scripts/migrate.cjs"], { ARCHIVE_DB_PATH: dbPath, ARCHIVE_MEDIA_DIR: mediaDir });
  const port = 33118;
  const server = spawn(process.execPath, ["--experimental-strip-types", "server/src/index.ts"], {
    cwd: root, env: { ...process.env, PORT: String(port), ARCHIVE_DB_PATH: dbPath, ARCHIVE_MEDIA_DIR: mediaDir }, stdio: "inherit",
  });
  try {
    await waitFor(`http://127.0.0.1:${port}/api/health`);
    const base = `http://127.0.0.1:${port}`;

    // Create notes to generate wikilinks via M2 pipeline
    let r = await j("POST", `${base}/api/notes`, { title: "Target A", body: "target a" }); assert(r.status===201); const a = r.body.note;
    r = await j("POST", `${base}/api/notes`, { title: "Target B", body: "target b" }); assert(r.status===201); const b = r.body.note;
    r = await j("POST", `${base}/api/notes`, { title: "Source S", body: "Links to [[Target A]] and [[Missing Thing]] and [[Target B]]" }); assert(r.status===201); const s = r.body.note;
    // verify unresolved exists in note link data (M2)
    r = await j("GET", `${base}/api/notes/${s.id}`); assert(r.status===200);
    assert(r.body.note.unresolvedLinks.some(u => /missing thing/i.test(u.raw_target)), `M2 unresolved present: ${JSON.stringify(r.body.note.unresolvedLinks)}`);

    // Seed typed relation and book/book_note directly in isolated temp DB (no CRUD API; truth source exists)
    const db = new DatabaseSync(dbPath);
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO books (id,title,author,status,created_at,updated_at) VALUES (?,?,?,?,?,?)`).run("book1","Book One","Author","reading",now,now);
    db.prepare(`INSERT INTO book_notes (note_id,book_id) VALUES (?,?)`).run(s.id, "book1");
    db.prepare(`INSERT INTO note_relations (id,source_id,target_id,kind,created_at) VALUES (?,?,?,?,?)`).run("rel1", s.id, a.id, "supports", now);
    db.close();

    // /api/connections all
    r = await j("GET", `${base}/api/connections?type=all&sort=row_id&order=asc&limit=50`);
    assert(r.status===200, `all status ${r.status} ${JSON.stringify(r.body)}`);
    assert(Array.isArray(r.body.items) && r.body.total >= 5, `total/items ${r.body.total} ${r.body.items?.length}`); // 3 wikilinks + 1 typed + 1 book_note
    // rowId and sourceRow identity
    for (const it of r.body.items) {
      assert(typeof it.rowId === "string" && it.rowId.length > 0, `rowId ${JSON.stringify(it)}`);
      assert(it.sourceRow && it.sourceRow.table, `sourceRow ${JSON.stringify(it)}`);
    }
    // unresolved wikilink preserved
    const unresolved = r.body.items.find(it => it.type === "wikilink" && it.to?.unresolved === true);
    assert(unresolved && unresolved.to.id === null && /missing/i.test(unresolved.to.rawTarget || ""), `unresolved preserved ${JSON.stringify(unresolved)}`);
    assert(unresolved.sourceRow.table === "note_links" && unresolved.sourceRow.occurrence, `wikilink rowId identity ${JSON.stringify(unresolved.sourceRow)}`);
    // resolved wikilink
    const resolvedW = r.body.items.find(it => it.type === "wikilink" && it.to?.id === a.id);
    assert(resolvedW && resolvedW.from?.id === s.id, `resolved wikilink ${JSON.stringify(resolvedW)}`);
    // typed relation
    const typed = r.body.items.find(it => it.type === "typed" && it.rowId.includes("rel1"));
    assert(typed && typed.relationKind === "supports" && typed.to?.id === a.id && typed.sourceRow.relationId === "rel1", `typed ${JSON.stringify(typed)}`);
    // book note
    const bn = r.body.items.find(it => it.type === "book_note");
    assert(bn && bn.to?.kind === "book" && bn.to.id === "book1" && bn.sourceRow.noteId === s.id && bn.sourceRow.bookId === "book1", `book_note ${JSON.stringify(bn)}`);
    console.log("1 mapping/rowId/unresolved/types: OK");

    // filters
    r = await j("GET", `${base}/api/connections?type=wikilink&noteId=${encodeURIComponent(s.id)}&direction=outgoing`);
    assert(r.status===200 && r.body.items.every(it => it.type==="wikilink" && it.from.id===s.id) && r.body.total === 3, `wikilink filter ${r.body.total}`);
    r = await j("GET", `${base}/api/connections?type=wikilink&noteId=${encodeURIComponent(a.id)}&direction=incoming`);
    assert(r.status===200 && r.body.items.some(it => it.from.id===s.id && it.to.id===a.id), `incoming ${JSON.stringify(r.body.items)}`);
    r = await j("GET", `${base}/api/connections?type=book_note&noteId=${encodeURIComponent(s.id)}`);
    assert(r.status===200 && r.body.total===1, `book_note filter ${r.body.total}`);
    console.log("2 filters/direction: OK");

    // pagination + stable cursors
    r = await j("GET", `${base}/api/connections?type=wikilink&noteId=${encodeURIComponent(s.id)}&sort=row_id&order=asc&limit=1`);
    assert(r.status===200 && r.body.items.length===1 && r.body.pageInfo.hasMore && r.body.pageInfo.nextCursor, `page1 ${JSON.stringify(r.body.pageInfo)}`);
    const first = r.body.items[0].rowId;
    r = await j("GET", `${base}/api/connections?type=wikilink&noteId=${encodeURIComponent(s.id)}&sort=row_id&order=asc&limit=1&cursor=${encodeURIComponent(r.body.pageInfo.nextCursor)}`);
    assert(r.status===200 && r.body.items.length===1 && r.body.items[0].rowId !== first, `page2 stable ${JSON.stringify(r.body.items)}`);
    // collect all pages
    const seen = new Set([first, r.body.items[0].rowId]);
    let cur = r.body.pageInfo.nextCursor;
    while (cur) {
      const nx = await j("GET", `${base}/api/connections?type=wikilink&noteId=${encodeURIComponent(s.id)}&sort=row_id&order=asc&limit=1&cursor=${encodeURIComponent(cur)}`);
      for (const it of nx.body.items) { assert(!seen.has(it.rowId), `duplicate cursor row ${it.rowId}`); seen.add(it.rowId); }
      cur = nx.body.pageInfo.nextCursor;
    }
    assert(seen.size === 3, `complete pages ${seen.size}`);
    console.log("3 stable cursors/pagination/complete: OK");

    // created_at sort for typed
    r = await j("GET", `${base}/api/connections?type=typed&sort=created_at&order=desc&limit=10`);
    assert(r.status===200 && r.body.items.length===1 && r.body.items[0].createdAt, `typed created_at sort ${JSON.stringify(r.body.items[0])}`);
    // invalid cursor
    r = await j("GET", `${base}/api/connections?cursor=not-a-cursor`);
    assert(r.status===400 && r.body.error?.code === "invalid_cursor", `invalid cursor ${r.status} ${JSON.stringify(r.body)}`);
    console.log("4 sorting/created_at/invalid cursor: OK");

    // integrity
    const db2 = new DatabaseSync(dbPath, { readOnly: true });
    assert(db2.prepare("PRAGMA integrity_check").get().integrity_check === "ok", "integrity ok");
    db2.close();
    console.log("\nCONNECTIONS M5-A TEST: PASS");
  } finally {
    server.kill();
    await Promise.race([new Promise(r=>server.on("close",r)), sleep(4000)]);
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
}
main().catch(e => { console.error(e?.stack||e); process.exit(1); });
