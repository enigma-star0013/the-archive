#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";

const root = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "archive-collections-"));
const dbPath = path.join(tmp, "archive.db");
const mediaDir = path.join(tmp, "media");
const backupDir = path.join(tmp, "backup-artifacts");
fs.mkdirSync(mediaDir, { recursive: true });
fs.mkdirSync(backupDir, { recursive: true });

function run(cmd, args, env = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: root, env: { ...process.env, ...env }, stdio: "inherit" });
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(" ")} exited ${code}`))));
  });
}
async function waitFor(url, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) { try { if ((await fetch(url)).ok) return; } catch {} await sleep(200); }
  throw new Error(`timeout ${url}`);
}
function j(method, url, body, headers = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) { init.headers["content-type"] = "application/json"; init.body = JSON.stringify(body); }
  return fetch(url, init).then(async (res) => ({ status: res.status, body: await res.json().catch(() => null) }));
}
function assert(cond, msg) { if (!cond) throw new Error(`FAIL: ${msg}`); }
function startServer(port) {
  return spawn(process.execPath, ["--experimental-strip-types", "server/src/index.ts"], {
    cwd: root, env: { ...process.env, PORT: String(port), ARCHIVE_DB_PATH: dbPath, ARCHIVE_MEDIA_DIR: mediaDir, BACKUP_OUT: backupDir },
    stdio: "inherit",
  });
}
async function stopServer(server) {
  if (!server || server.exitCode != null) return;
  server.kill();
  await Promise.race([new Promise((r) => server.on("close", r)), sleep(5000)]);
}

async function main() {
  await run(process.execPath, ["scripts/migrate.cjs"], { ARCHIVE_DB_PATH: dbPath, ARCHIVE_MEDIA_DIR: mediaDir });
  const port = 33108;
  let server = startServer(port);
  try {
    await waitFor(`http://127.0.0.1:${port}/api/health`);
    const base = `http://127.0.0.1:${port}`;

    // create live notes
    const mkNote = async (title) => { const r = await j("POST", `${base}/api/notes`, { title, body: `body ${title}` }); assert(r.status === 201, `create note ${title} ${r.status}`); return r.body.note; };
    const n1 = await mkNote("Alpha Note");
    const n2 = await mkNote("Beta Note");
    const n3 = await mkNote("Gamma Note");

    // kind validation / title validation
    let r = await j("POST", `${base}/api/collections`, { title: "   ", kind: "note_set" });
    assert(r.status === 400, `empty title rejected ${r.status}`);
    r = await j("POST", `${base}/api/collections`, { title: "Bad kind", kind: "book_shelf" });
    assert(r.status === 400, `kind validation ${r.status}`);

    // create
    r = await j("POST", `${base}/api/collections`, { title: "  Zeta Set  ", kind: "note_set", description: "d", pinned: false });
    assert(r.status === 201, `create ${r.status} ${JSON.stringify(r.body)}`);
    const zeta = r.body.collection;
    assert(zeta.title === "Zeta Set" && zeta.kind === "note_set" && zeta.visibleItemCount === 0, `create shape ${JSON.stringify(zeta)}`);
    console.log("1 create/read/validation: OK");

    // case-insensitive uniqueness
    r = await j("POST", `${base}/api/collections`, { title: "zeta set", kind: "note_set" });
    assert(r.status === 409, `CI uniqueness ${r.status}`);
    // rename conflict
    r = await j("POST", `${base}/api/collections`, { title: "Alpha Set", kind: "note_set", pinned: true });
    assert(r.status === 201, `create alpha ${r.status}`); const alpha = r.body.collection;
    r = await j("PATCH", `${base}/api/collections/${zeta.id}`, { title: "ALPHA SET" });
    assert(r.status === 409, `rename conflict ${r.status}`);
    console.log("2 title/CI uniqueness/kind: OK");

    // pinned+alphabetical ordering with deterministic tie-breaker
    r = await j("POST", `${base}/api/collections`, { title: "beta set", kind: "note_set" }); assert(r.status===201); const beta = r.body.collection;
    r = await j("GET", `${base}/api/collections`);
    const titles = r.body.collections.map((c) => c.title);
    assert(titles[0] === "Alpha Set", `pinned first ${JSON.stringify(titles)}`); // pinned
    // remaining alpha already pinned? alpha pinned true, beta/zeta not; alphabetical among non-pinned: beta set, Zeta Set
    assert(titles[1].toLowerCase() === "beta set" && titles[2].toLowerCase() === "zeta set", `alphabetical ${JSON.stringify(titles)}`);
    console.log("3 pinned/alphabetical ordering: OK");

    // membership add/remove/replace, duplicate prevention, multiple collections same note
    r = await j("POST", `${base}/api/collections/${zeta.id}/items`, { noteId: n1.id }); assert(r.status === 200, `add n1 ${r.status}`);
    r = await j("POST", `${base}/api/collections/${zeta.id}/items`, { noteId: n1.id }); assert(r.status === 200 && r.body.items.filter(i=>i.note_id===n1.id).length===1, `duplicate prevented ${JSON.stringify(r.body.items)}`);
    r = await j("POST", `${base}/api/collections/${zeta.id}/items`, { noteId: n2.id }); assert(r.status === 200, `add n2 ${r.status}`);
    r = await j("POST", `${base}/api/collections/${beta.id}/items`, { noteId: n1.id }); assert(r.status === 200, `same note multiple collections ${r.status}`);
    r = await j("GET", `${base}/api/collections/${zeta.id}`);
    assert(r.body.items.length === 2 && r.body.collection.visibleItemCount === 2, `counts ${JSON.stringify(r.body.collection)}`);
    // remove
    r = await j("DELETE", `${base}/api/collections/${zeta.id}/items/${n2.id}`); assert(r.status === 200 && r.body.items.length === 1, `remove ${r.status}`);
    // replace
    r = await j("PUT", `${base}/api/collections/${zeta.id}/items`, { noteIds: [n2.id, n1.id, n3.id] }); assert(r.status === 200, `replace ${r.status}`);
    assert(r.body.items.map(i=>i.note_id).join(",") === [n2.id,n1.id,n3.id].join(","), `replace order ${JSON.stringify(r.body.items)}`);
    // invalid/missing refs
    r = await j("POST", `${base}/api/collections/${zeta.id}/items`, { noteId: "missing" }); assert(r.status === 404, `missing note ${r.status}`);
    r = await j("GET", `${base}/api/collections/missing`); assert(r.status === 404, `missing collection ${r.status}`);
    console.log("4 membership add/remove/replace/duplicate/multi/refs: OK");

    // manual reorder, deterministic, persistence after restart
    r = await j("POST", `${base}/api/collections/${zeta.id}/items/reorder`, { noteIds: [n3.id, n1.id, n2.id] }); assert(r.status === 200, `reorder ${r.status}`);
    assert(r.body.items.map(i=>i.note_id).join(",") === [n3.id,n1.id,n2.id].join(","), `reorder result`);
    r = await j("POST", `${base}/api/collections/${zeta.id}/items/reorder`, { noteIds: [n3.id, n1.id] }); assert(r.status === 400, `reorder must include all ${r.status}`);
    await stopServer(server);
    server = startServer(port);
    await waitFor(`http://127.0.0.1:${port}/api/health`);
    r = await j("GET", `${base}/api/collections/${zeta.id}`);
    assert(r.body.items.map(i=>i.note_id).join(",") === [n3.id,n1.id,n2.id].join(","), `persistence after restart ${JSON.stringify(r.body.items)}`);
    console.log("5 reorder deterministic + persistence after restart: OK");

    // trashed-note hiding and restoration at previous position
    // zeta currently [n3,n1,n2]; trash n1
    r = await j("DELETE", `${base}/api/notes/${n1.id}`); assert(r.status === 200, `trash n1 ${r.status}`);
    r = await j("GET", `${base}/api/collections/${zeta.id}`);
    assert(r.body.items.map(i=>i.note_id).join(",") === [n3.id,n2.id].join(","), `trashed hidden ${JSON.stringify(r.body.items)}`);
    assert(r.body.collection.visibleItemCount === 2, `visible count excludes trashed ${r.body.collection.visibleItemCount}`);
    // cannot add trashed note
    r = await j("POST", `${base}/api/collections/${alpha.id}/items`, { noteId: n1.id }); assert(r.status === 409, `add trashed rejected ${r.status}`);
    // restore n1 -> reappears at previous position (membership persisted)
    r = await j("POST", `${base}/api/trash/${n1.id}/restore`); assert(r.status === 200, `restore ${r.status}`);
    r = await j("GET", `${base}/api/collections/${zeta.id}`);
    assert(r.body.items.map(i=>i.note_id).join(",") === [n3.id,n1.id,n2.id].join(","), `restore previous position ${JSON.stringify(r.body.items)}`);
    console.log("6 trashed hide + restore previous position + visible counts: OK");

    // permanent-delete cascade (trashed only)
    const nDel = await mkNote("Delete Me");
    await j("POST", `${base}/api/collections/${zeta.id}/items`, { noteId: nDel.id });
    await j("DELETE", `${base}/api/notes/${nDel.id}`); // trash
    await j("DELETE", `${base}/api/trash/${nDel.id}`); // permanent
    r = await j("GET", `${base}/api/collections/${zeta.id}`);
    assert(!r.body.items.some(i=>i.note_id===nDel.id), `cascade removed membership`);
    // verify via DB FK effect (collection_items row gone)
    {
      const db = new DatabaseSync(dbPath, { readOnly: true });
      const row = db.prepare(`SELECT count(*) c FROM collection_items WHERE note_id=?`).get(nDel.id);
      assert(row.c === 0, `db cascade ${JSON.stringify(row)}`);
      assert(db.prepare("PRAGMA integrity_check").get().integrity_check === "ok", "integrity ok");
      db.close();
    }
    console.log("7 permanent-delete cascade + integrity: OK");

    // collection deletion without note deletion + empty collection valid
    const nKeep = await mkNote("Keep Me");
    r = await j("POST", `${base}/api/collections`, { title: "Disposable Set", kind: "note_set" }); const disp = r.body.collection;
    await j("POST", `${base}/api/collections/${disp.id}/items`, { noteId: nKeep.id });
    r = await j("GET", `${base}/api/collections/${disp.id}`); assert(r.body.items.length===1, "disp has item");
    r = await j("DELETE", `${base}/api/collections/${disp.id}`); assert(r.status === 200 && r.body.deleted === true, `delete collection ${r.status}`);
    r = await j("GET", `${base}/api/notes/${nKeep.id}`); assert(r.status === 200, "member note still exists");
    r = await j("POST", `${base}/api/collections`, { title: "Empty Set", kind: "note_set" }); assert(r.status===201 && r.body.collection.visibleItemCount===0, "empty valid");
    console.log("8 collection delete keeps notes + empty valid: OK");

    // update metadata, rename doesn't affect membership
    const before = await j("GET", `${base}/api/collections/${zeta.id}`);
    r = await j("PATCH", `${base}/api/collections/${zeta.id}`, { title: "Zeta Renamed", description: "renamed", pinned: true, icon: "i", color: "c" });
    assert(r.status === 200 && r.body.collection.title === "Zeta Renamed" && r.body.collection.pinned === 1, `update ${JSON.stringify(r.body.collection)}`);
    const after = await j("GET", `${base}/api/collections/${zeta.id}`);
    assert(after.body.items.map(i=>i.note_id).join(",") === before.body.items.map(i=>i.note_id).join(","), "rename preserved membership");
    console.log("9 update metadata/rename preserves membership: OK");

    // note collections picker endpoint
    r = await j("GET", `${base}/api/notes/${n3.id}/collections`);
    assert(r.status === 200 && r.body.collections.some(c => c.id === zeta.id && c.hasNote === true), `picker hasNote ${JSON.stringify(r.body.collections.find(c=>c.id===zeta.id))}`);
    console.log("10 reading-room picker endpoint: OK");

    // backup/restore with populated collections
    r = await j("POST", `${base}/api/backup`);
    assert(r.status === 200 && r.body.backup, `backup ${r.status} ${JSON.stringify(r.body)}`);
    const zip = r.body.backup;
    const restoreOut = path.join(tmp, "restore-out");
    // restore via backup service in-process (TS) using a spawned node
    const restoreScript = `
      import { restore } from './server/src/services/backup.ts';
      const r = await restore(${JSON.stringify(zip)}, ${JSON.stringify(restoreOut)});
      if(!r.verified) { console.error(r); process.exit(2); }
      const { DatabaseSync } = await import('node:sqlite');
      const db = new DatabaseSync(${JSON.stringify(path.join(restoreOut,'archive.db'))}, {readOnly:true});
      const cols = db.prepare('SELECT count(*) c FROM collections').get().c;
      const items = db.prepare('SELECT count(*) c FROM collection_items').get().c;
      console.log(JSON.stringify({cols,items}));
      db.close();
    `;
    const rr = await new Promise((resolve) => {
      const p = spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", restoreScript], { cwd: root, env: process.env, stdio: ["ignore","pipe","pipe"] });
      let out="", err=""; p.stdout.on("data",d=>out+=d); p.stderr.on("data",d=>err+=d);
      p.on("close",(code)=>resolve({code,out,err}));
    });
    assert(rr.code === 0, `restore failed ${rr.code} ${rr.err}\n${rr.out}`);
    const restored = JSON.parse(rr.out.trim().split(/\r?\n/).pop());
    assert(restored.cols >= 3 && restored.items >= 3, `restored collections/items ${JSON.stringify(restored)}`);
    console.log("11 backup/restore with populated collections: OK", restored);

    // final DB integrity
    {
      const db = new DatabaseSync(dbPath, { readOnly: true });
      assert(db.prepare("PRAGMA integrity_check").get().integrity_check === "ok", "final integrity");
      db.close();
    }
    console.log("\nCOLLECTIONS M4 TEST: PASS");
  } finally {
    await stopServer(server);
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
}

main().catch((e) => { console.error(e?.stack || e); process.exit(1); });
