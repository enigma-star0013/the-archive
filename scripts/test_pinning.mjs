#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
const root = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "archive-pin-"));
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
async function waitFor(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) { try { if ((await fetch(url)).ok) return; } catch {} await sleep(200); } throw new Error(`timeout ${url}`);
}
function j(method, url, body, headers = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) { init.headers["content-type"] = "application/json"; init.body = JSON.stringify(body); }
  return fetch(url, init).then(async (res) => ({ status: res.status, body: await res.json().catch(() => null), headers: res.headers }));
}
async function main() {
  await run(process.execPath, ["scripts/migrate.cjs"], { ARCHIVE_DB_PATH: dbPath, ARCHIVE_MEDIA_DIR: mediaDir });
  const port = 33006;
  const server = spawn(process.execPath, ["--experimental-strip-types", "server/src/index.ts"], { cwd: root, env: { ...process.env, PORT:String(port), ARCHIVE_DB_PATH: dbPath, ARCHIVE_MEDIA_DIR: mediaDir }, stdio: "inherit" });
  try {
    await waitFor(`http://127.0.0.1:${port}/api/health`);
    const c = await j("POST", `http://127.0.0.1:${port}/api/notes`, { title: "Pin me", body: "pin body" });
    if (c.status !== 201) throw new Error(`create ${c.status}`);
    let n = c.body.note;
    if (n.pinned !== 0) throw new Error("default not pinned");
    // pin
    let p = await j("PATCH", `http://127.0.0.1:${port}/api/notes/${n.id}`, { pinned: true }, { "If-Match": `"${n.version}"` });
    if (p.status !== 200 || p.body.note.pinned !== 1) throw new Error(`pin failed ${p.status} ${JSON.stringify(p.body)}`);
    n = p.body.note;
    // unpin
    p = await j("PATCH", `http://127.0.0.1:${port}/api/notes/${n.id}`, { pinned: false }, { "If-Match": `"${n.version}"` });
    if (p.status !== 200 || p.body.note.pinned !== 0) throw new Error(`unpin failed ${p.status}`);
    n = p.body.note;
    // pin again, stale update rejected
    p = await j("PATCH", `http://127.0.0.1:${port}/api/notes/${n.id}`, { pinned: true }, { "If-Match": `"${n.version}"` });
    if (p.status !== 200) throw new Error("repin failed");
    const staleV = n.version; // old
    n = p.body.note;
    const stale = await j("PATCH", `http://127.0.0.1:${port}/api/notes/${n.id}`, { pinned: false }, { "If-Match": `"${staleV}"` });
    if (stale.status !== 409) throw new Error(`stale expected 409 got ${stale.status}`);
    // trashed note cannot be edited/pinned
    await j("DELETE", `http://127.0.0.1:${port}/api/notes/${n.id}`);
    const t = await j("PATCH", `http://127.0.0.1:${port}/api/notes/${n.id}`, { pinned: false }, { "If-Match": `"${n.version}"` });
    if (t.status !== 409 && t.status !== 404) throw new Error(`trashed pin expected conflict/not-found got ${t.status}`);
    // pinned search filter
    const c2 = await j("POST", `http://127.0.0.1:${port}/api/notes`, { title: "SearchPinned", body: "unique token pinsearchxyz" });
    const n2 = c2.body.note;
    await j("PATCH", `http://127.0.0.1:${port}/api/notes/${n2.id}`, { pinned: true }, { "If-Match": `"${n2.version}"` });
    let s = await fetch(`http://127.0.0.1:${port}/api/search?q=pinsearchxyz&pinned=only`).then(r=>r.json());
    if (!s.results?.find(x=>x.note_id===n2.id)) throw new Error("pinned search filter failed");
    // persistence after restart
    server.kill("SIGTERM"); await sleep(400);
    const server2 = spawn(process.execPath, ["--experimental-strip-types", "server/src/index.ts"], { cwd: root, env: { ...process.env, PORT:String(port), ARCHIVE_DB_PATH: dbPath, ARCHIVE_MEDIA_DIR: mediaDir }, stdio: "inherit" });
    try {
      await waitFor(`http://127.0.0.1:${port}/api/health`);
      const g = await fetch(`http://127.0.0.1:${port}/api/notes/${n2.id}`).then(r=>r.json());
      if (g.note?.pinned !== 1) throw new Error("pinned not persisted after restart");
    } finally { try{server2.kill("SIGTERM")}catch{} }
    console.log("PINNING TEST PASS");
  } finally {
    try { server.kill("SIGTERM"); } catch {}
    await sleep(200);
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
}
main().catch(e=>{ console.error(e.stack||e.message); process.exit(1); });
