/**
 * M1 API acceptance (default: ISOLATED). Creates a fresh temporary DB+media dir,
 * runs migrations, starts an API server bound to that temp DB on an ephemeral
 * local port, runs assertions, then stops the server and deletes the temp dir.
 * NEVER targets the real data/archive.db or manual notes.
 *
 * Explicit external-server mode (opt-in only): M1_TEST_USE_BASE_URL=1 BASE_URL=...
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function j(base, method, p, body, headers = {}) {
  const hasBody = body !== undefined;
  const res = await fetch(base + p, {
    method,
    headers: hasBody ? { "content-type": "application/json", ...headers } : { ...headers },
    body: hasBody ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, json, headers: res.headers };
}

async function runAssertions(base) {
  const run = crypto.randomUUID().slice(0, 8);
  const T = (s) => `M1T ${run} ${s}`;

  // 17/18: M0 integrity + D1/D2 health (schema >=2 for forward-compatible milestones)
  let r = await j(base, "GET", "/api/health");
  assert.equal(r.status, 200);
  assert.equal(r.json.integrity.ok, true, "health integrity");
  assert.ok(r.json.schema >= 2, "health schema should be >=2, got " + r.json.schema);
  assert.equal(r.json.backup?.status, "not_tracked", "backup status");
  assert.equal(r.json.backup?.ok, null, "backup ok null when not tracked");
  assert.equal(r.json.backup?.zipped, 0, "backup zipped");
  r = await j(base, "GET", "/api/integrity");
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true, "integrity ok");
  console.log("M0 health/integrity + D1/D2: OK (schema=" + (await j(base,"GET","/api/health")).json.schema + ")");

  // 1. create
  r = await j(base, "POST", "/api/notes", { title: T("Note"), body: "# Hello\n\nThis is **markdown**." });
  assert.equal(r.status, 201, "create: " + JSON.stringify(r.json));
  const note = r.json.note;
  assert.ok(note.id); assert.equal(note.title, T("Note")); assert.equal(note.version, 1);
  assert.ok(note.word_count >= 2); assert.ok(typeof note.excerpt === "string");
  console.log("1 create: OK", note.id, "v" + note.version);

  // 2. retrieve
  r = await j(base, "GET", `/api/notes/${note.id}`); assert.equal(r.status, 200);
  assert.equal(r.json.note.body, "# Hello\n\nThis is **markdown**.");
  console.log("2 retrieve: OK");

  // 3. edit
  r = await j(base, "PATCH", `/api/notes/${note.id}`, { title: T("Note Edited"), body: "# Updated\n\n- item\n- item2" }, { "If-Match": `"${note.version}"` });
  assert.equal(r.status, 200, "edit: " + JSON.stringify(r.json));
  assert.equal(r.json.note.title, T("Note Edited"));
  assert.equal(r.json.note.version, 2);
  console.log("3 edit: OK v" + r.json.note.version);
  let v = r.json.note.version;

  // 5. persistence
  r = await j(base, "GET", `/api/notes/${note.id}`); assert.equal(r.json.note.title, T("Note Edited")); assert.equal(r.json.note.version, v);
  console.log("5 persistence: OK");

  // 6. duplicate live title case-insensitively
  r = await j(base, "POST", "/api/notes", { title: T("note edited"), body: "x" });
  assert.equal(r.status, 409, "dup: " + JSON.stringify(r.json));
  console.log("6 duplicate title rejected: OK", r.json.error?.code);

  // 7/8. stale update -> 409, never silently overwrites
  r = await j(base, "PATCH", `/api/notes/${note.id}`, { body: "STALE WRITE" }, { "If-Match": `"1"` });
  assert.equal(r.status, 409, "stale: " + JSON.stringify(r.json));
  r = await j(base, "GET", `/api/notes/${note.id}`);
  assert.ok(!String(r.json.note.body).includes("STALE WRITE"), "newer content was overwritten!");
  assert.equal(r.json.note.version, v);
  console.log("7/8 stale 409, no overwrite: OK");

  // second note
  r = await j(base, "POST", "/api/notes", { title: T("Second"), body: "two" });
  assert.equal(r.status, 201);
  const n2 = r.json.note;

  // 10. soft delete
  r = await j(base, "DELETE", `/api/notes/${note.id}`); assert.equal(r.status, 200, "soft del: " + JSON.stringify(r.json));
  console.log("10 soft delete: OK");
  // 11. disappears from live library
  r = await j(base, "GET", "/api/notes"); assert.ok(!r.json.notes.find(n => n.id === note.id));
  console.log("11 not in live library: OK");
  // 12. appears in trash
  r = await j(base, "GET", "/api/trash"); assert.ok(r.json.notes.find(n => n.id === note.id));
  console.log("12 in trash: OK");
  // 13. restore
  r = await j(base, "POST", `/api/trash/${note.id}/restore`); assert.equal(r.status, 200, "restore: " + JSON.stringify(r.json));
  assert.equal(r.json.note.trashed_at, null);
  console.log("13 restore: OK");
  // trash again then permanent delete
  await j(base, "DELETE", `/api/notes/${note.id}`);
  // 15. cannot permanently delete a live note
  r = await j(base, "DELETE", `/api/trash/${n2.id}`); assert.equal(r.status, 409, "perm delete live: " + JSON.stringify(r.json));
  console.log("15 permanent delete of live note rejected: OK", r.json.error?.code);
  // 14. permanently delete trashed note
  r = await j(base, "DELETE", `/api/trash/${note.id}`); assert.equal(r.status, 200, "perm: " + JSON.stringify(r.json));
  r = await j(base, "GET", `/api/notes/${note.id}`); assert.equal(r.status, 404);
  console.log("14 permanent delete: OK");

  // cleanup n2
  await j(base, "DELETE", `/api/notes/${n2.id}`);
  await j(base, "DELETE", `/api/trash/${n2.id}`);

  r = await j(base, "GET", "/api/integrity"); assert.equal(r.json.ok, true);
  console.log("Final integrity: OK");
  console.log("\nM1 API ACCEPTANCE (backend items): PASS");
}

async function waitForHealth(base, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(base + "/api/health");
      if (r.ok) return;
    } catch {}
    await sleep(150);
  }
  throw new Error("Timed out waiting for isolated API at " + base);
}

function killTree(child) {
  if (!child || child.pid == null) return;
  try {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else child.kill("SIGTERM");
  } catch {}
}

async function runIsolated() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "the-archive-m1test-"));
  const dbPath = path.join(tmp, "archive.db");
  const mediaDir = path.join(tmp, "media");
  fs.mkdirSync(mediaDir, { recursive: true });
  fs.writeFileSync(dbPath, "");

  const mig = spawnSync(process.execPath, [path.join(root, "scripts", "migrate.cjs")], {
    cwd: root,
    env: { ...process.env, ARCHIVE_DB_PATH: dbPath },
    encoding: "utf8",
  });
  if (mig.status !== 0) {
    console.error(mig.stdout); console.error(mig.stderr);
    throw new Error("migrate failed for temp DB (status " + mig.status + ")");
  }

  const port = 3200 + Math.floor(Math.random() * 400);
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["--experimental-strip-types", path.join(root, "server", "src", "index.ts")], {
    cwd: root,
    env: { ...process.env, PORT: String(port), ARCHIVE_DB_PATH: dbPath, ARCHIVE_MEDIA_DIR: mediaDir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));

  try {
    await waitForHealth(base);
    console.log("[isolated] temp DB:", dbPath);
    console.log("[isolated] server:", base);
    await runAssertions(base);
  } finally {
    killTree(child);
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
}

async function main() {
  if (process.env.M1_TEST_USE_BASE_URL === "1" && process.env.BASE_URL) {
    console.log("[external BASE_URL mode - explicit opt-in]", process.env.BASE_URL);
    await runAssertions(process.env.BASE_URL);
    return;
  }
  await runIsolated();
}

main().catch(e => { console.error(e.stack || e); process.exit(1); });
