#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
const root = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "archive-tags-"));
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
  while (Date.now() - start < timeoutMs) { try { if ((await fetch(url)).ok) return; } catch {} await sleep(200); }
  throw new Error(`timeout ${url}`);
}
function j(method, url, body) {
  const init = { method, headers: {} };
  if (body !== undefined) { init.headers["content-type"] = "application/json"; init.body = JSON.stringify(body); }
  return fetch(url, init).then(async (res) => ({ status: res.status, body: await res.json().catch(() => null) }));
}
async function main() {
  await run(process.execPath, ["scripts/migrate.cjs"], { ARCHIVE_DB_PATH: dbPath, ARCHIVE_MEDIA_DIR: mediaDir });
  const port = 33007;
  const server = spawn(process.execPath, ["--experimental-strip-types", "server/src/index.ts"], {
    cwd: root, env: { ...process.env, PORT: String(port), ARCHIVE_DB_PATH: dbPath, ARCHIVE_MEDIA_DIR: mediaDir }, stdio: "inherit",
  });
  try {
    await waitFor(`http://127.0.0.1:${port}/api/health`);
    // create tags, normalization and case-insensitive uniqueness
    let r = await j("POST", `http://127.0.0.1:${port}/api/tags`, { name: "  Philosophy   of   Mind  " });
    if (r.status !== 201) throw new Error(`create tag ${r.status} ${JSON.stringify(r.body)}`);
    const t1 = r.body.tag;
    if (t1.name !== "Philosophy of Mind") throw new Error(`normalization failed: ${JSON.stringify(t1.name)}`);
    r = await j("POST", `http://127.0.0.1:${port}/api/tags`, { name: "philosophy of mind" });
    if (r.status !== 409) throw new Error(`case-insensitive conflict expected 409 got ${r.status}`);
    r = await j("POST", `http://127.0.0.1:${port}/api/tags`, { name: "History" });
    if (r.status !== 201) throw new Error(`create t2 ${r.status}`);
    const t2 = r.body.tag;
    r = await j("POST", `http://127.0.0.1:${port}/api/tags`, { name: "Urdu" });
    const t3 = r.body.tag;
    // list
    r = await j("GET", `http://127.0.0.1:${port}/api/tags`);
    if (r.status !== 200 || !r.body.tags.some(x=>x.id===t1.id)) throw new Error("list tags failed");
    // patch rename conflict
    r = await j("PATCH", `http://127.0.0.1:${port}/api/tags/${t2.id}`, { name: "PHILOSOPHY OF MIND" });
    if (r.status !== 409) throw new Error(`rename conflict expected 409 got ${r.status}`);
    r = await j("PATCH", `http://127.0.0.1:${port}/api/tags/${t2.id}`, { name: "  World  History " });
    if (r.status !== 200 || r.body.tag.name !== "World History") throw new Error(`rename ${r.status} ${JSON.stringify(r.body)}`);
    // note + assignments
    const cn = await j("POST", `http://127.0.0.1:${port}/api/notes`, { title: "Tagged note", body: "body" });
    if (cn.status !== 201) throw new Error("create note failed");
    let note = cn.body.note;
    r = await j("PUT", `http://127.0.0.1:${port}/api/notes/${note.id}/tags`, { tagIds: [t1.id, t2.id, t1.id] });
    if (r.status !== 200 || r.body.tags.length !== 2) throw new Error(`replace tags ${r.status} ${JSON.stringify(r.body)}`);
    r = await j("POST", `http://127.0.0.1:${port}/api/notes/${note.id}/tags/${t3.id}`);
    if (r.status !== 200 || r.body.tags.length !== 3) throw new Error(`add tag ${r.status}`);
    r = await j("DELETE", `http://127.0.0.1:${port}/api/notes/${note.id}/tags/${t3.id}`);
    if (r.status !== 200 || r.body.tags.length !== 2) throw new Error(`remove tag ${r.status}`);
    r = await j("GET", `http://127.0.0.1:${port}/api/notes/${note.id}/tags`);
    if (r.status !== 200 || r.body.tags.length !== 2) throw new Error("get note tags failed");
    // unrelated note edit preserves tags and increments note version; tag ops must not increment note version
    const vBefore = note.version;
    const up = await fetch(`http://127.0.0.1:${port}/api/notes/${note.id}`, { method:"PATCH", headers:{"content-type":"application/json","If-Match":`"${vBefore}"`}, body: JSON.stringify({ body: "body edited" }) }).then(async res=>({status:res.status, body:await res.json()}));
    if (up.status !== 200) throw new Error(`note edit ${up.status}`);
    if (up.body.note.version !== vBefore + 1) throw new Error("version not incremented on content edit");
    r = await j("GET", `http://127.0.0.1:${port}/api/notes/${note.id}/tags`);
    if (r.body.tags.length !== 2) throw new Error("tags lost after note edit");
    // tag op does not change note version
    const nv = up.body.note.version;
    await j("POST", `http://127.0.0.1:${port}/api/notes/${note.id}/tags/${t3.id}`);
    const after = await fetch(`http://127.0.0.1:${port}/api/notes/${note.id}`).then(x=>x.json());
    if (after.note.version !== nv) throw new Error(`tag op changed note version ${after.note.version} vs ${nv}`);
    // delete tag removes assignments (cascade)
    r = await j("DELETE", `http://127.0.0.1:${port}/api/tags/${t1.id}`);
    if (r.status !== 200) throw new Error(`delete tag ${r.status}`);
    r = await j("GET", `http://127.0.0.1:${port}/api/notes/${note.id}/tags`);
    if (r.body.tags.some(x=>x.id===t1.id)) throw new Error("deleted tag assignment remained");
    // note delete cascades note_tags (check by replacing and deleting note)
    const cn2 = await j("POST", `http://127.0.0.1:${port}/api/notes`, { title: "Delete cascade", body: "x" });
    const note2 = cn2.body.note;
    await j("PUT", `http://127.0.0.1:${port}/api/notes/${note2.id}/tags`, { tagIds: [t2.id] });
    await fetch(`http://127.0.0.1:${port}/api/notes/${note2.id}`, { method:"DELETE" }); // trash
    await fetch(`http://127.0.0.1:${port}/api/notes/${note2.id}/permanent`, { method:"DELETE" }); // permanent
    // trashed note cannot be tagged
    await fetch(`http://127.0.0.1:${port}/api/notes/${note.id}`, { method:"DELETE" });
    r = await j("PUT", `http://127.0.0.1:${port}/api/notes/${note.id}/tags`, { tagIds: [t2.id] });
    if (r.status !== 409 && r.status !== 404) throw new Error(`trashed tag expected 409 got ${r.status}`);
    console.log("M4 TAGS API TEST PASS");
  } finally {
    try { server.kill("SIGTERM"); } catch {}
    await sleep(200);
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
}
main().catch(e=>{ console.error(e.stack||e.message); process.exit(1); });
