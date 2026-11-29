/**
 * M5-D New Note default-title fallback (ISOLATED).
 * Covers: default available, alias conflict, live-title conflict, multiple collisions,
 * success after fallback, retry exhaustion, non-conflict errors do not retry,
 * existing aliases/notes unchanged. Never touches live data/archive.db.
 */
import assert from "node:assert/strict";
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

/** Mirror of web/src/lib/createNoteWithFallback.ts logic for isolated verification. */
function isRetryableTitleConflict(err) {
  if (!err || err.status !== 409) return false;
  return err.code === "alias_conflict" || err.code === "duplicate_title";
}
async function createNoteWithFallback(create, opts = {}) {
  const baseTitle = opts.baseTitle ?? "Untitled note";
  const maxAttempts = Math.max(1, Math.min(100, opts.maxAttempts ?? 20));
  const body = opts.body ?? "";
  let lastConflict = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const title = attempt === 1 ? baseTitle : `${baseTitle} ${attempt}`;
    try {
      const res = await create({ title, body });
      return { note: res.note, titleUsed: title, attempts: attempt };
    } catch (err) {
      if (isRetryableTitleConflict(err)) { lastConflict = err; continue; }
      throw err;
    }
  }
  const msg = lastConflict?.message || "Title conflicts prevented creating a new note.";
  const exhausted = new Error(`Could not create a new untitled note after ${maxAttempts} attempts: ${msg}`);
  exhausted.status = 409; exhausted.code = "untitled_fallback_exhausted"; exhausted.cause = lastConflict;
  throw exhausted;
}

async function testFallbackLogic() {
  // default available
  {
    let calls = 0;
    const out = await createNoteWithFallback(async ({ title }) => { calls++; return { note: { id: "1", title } }; });
    assert.equal(out.titleUsed, "Untitled note"); assert.equal(out.attempts, 1); assert.equal(calls, 1);
  }
  // alias conflict then success
  {
    let calls = 0;
    const out = await createNoteWithFallback(async ({ title }) => {
      calls++;
      if (title === "Untitled note") throw Object.assign(new Error("alias"), { status: 409, code: "alias_conflict" });
      return { note: { id: "2", title } };
    });
    assert.equal(out.titleUsed, "Untitled note 2"); assert.equal(out.attempts, 2); assert.equal(calls, 2);
  }
  // duplicate title then success
  {
    let calls = 0;
    const out = await createNoteWithFallback(async ({ title }) => {
      calls++;
      if (title === "Untitled note") throw Object.assign(new Error("dup"), { status: 409, code: "duplicate_title" });
      return { note: { id: "3", title } };
    });
    assert.equal(out.titleUsed, "Untitled note 2"); assert.equal(out.attempts, 2);
  }
  // multiple collisions
  {
    let calls = 0;
    const blocked = new Set(["Untitled note", "Untitled note 2", "Untitled note 3"]);
    const out = await createNoteWithFallback(async ({ title }) => {
      calls++;
      if (blocked.has(title)) throw Object.assign(new Error("dup"), { status: 409, code: "duplicate_title" });
      return { note: { id: "4", title } };
    });
    assert.equal(out.titleUsed, "Untitled note 4"); assert.equal(out.attempts, 4); assert.equal(calls, 4);
  }
  // retry limit exhaustion
  {
    let calls = 0;
    await assert.rejects(async () => createNoteWithFallback(async () => {
      calls++;
      throw Object.assign(new Error("alias"), { status: 409, code: "alias_conflict", message: "conflict" });
    }, { maxAttempts: 3 }), (e) => e && e.code === "untitled_fallback_exhausted" && e.status === 409);
    assert.equal(calls, 3);
  }
  // non-conflict errors do not trigger retries
  {
    let calls = 0;
    await assert.rejects(async () => createNoteWithFallback(async () => {
      calls++;
      throw Object.assign(new Error("server"), { status: 500, code: "internal_error" });
    }), (e) => e && e.code === "internal_error");
    assert.equal(calls, 1);
  }
  // 409 but unrelated code does not retry
  {
    let calls = 0;
    await assert.rejects(async () => createNoteWithFallback(async () => {
      calls++;
      throw Object.assign(new Error("other"), { status: 409, code: "note_trashed" });
    }), (e) => e && e.code === "note_trashed");
    assert.equal(calls, 1);
  }
  console.log("fallback logic (mocked): OK");
}

async function runBackendAssertions(base, tempDir) {
  // Seed: create a note, rename it away from "Untitled note" to create a preserved alias, leaving no live "Untitled note"
  // 1) create as Untitled note
  let r = await j(base, "POST", "/api/notes", { title: "Untitled note", body: "" });
  assert.equal(r.status, 201, "seed create: " + JSON.stringify(r.json));
  const seed = r.json.note;
  const seedId = seed.id;
  // 2) rename -> records old title as alias for this note
  r = await j(base, "PATCH", `/api/notes/${seedId}`, { title: "Renamed Seed Owner" }, { "If-Match": `"${seed.version}"` });
  assert.equal(r.status, 200, "seed rename: " + JSON.stringify(r.json));
  const seedV2 = r.json.note.version;

  // Inspect alias exists and owner unchanged
  const Database = (await import("node:sqlite")).Database;
  const db = new Database(path.join(tempDir, "archive.db"), { readOnly: true });
  const alias = db.prepare("SELECT alias,note_id,display_title FROM note_aliases WHERE alias='untitled note'").get();
  assert.ok(alias, "preserved alias should exist");
  assert.equal(alias.note_id, seedId);
  const owner = db.prepare("SELECT id,title,trashed_at FROM notes WHERE id=?").get(seedId);
  assert.equal(owner.title, "Renamed Seed Owner");
  db.close();
  console.log("backend seed (alias preserved, owner unchanged): OK");

  // Default title now collides with alias (reproduces reported bug)
  r = await j(base, "POST", "/api/notes", { title: "Untitled note", body: "" });
  assert.equal(r.status, 409, "alias collision repro: " + JSON.stringify(r.json));
  assert.equal(r.json?.error?.code, "alias_conflict");
  console.log("backend alias collision reproduces: OK");

  // Fallback candidate succeeds via real API (simulating wired behavior)
  const createViaApi = async ({ title, body }) => {
    const res = await j(base, "POST", "/api/notes", { title, body: body ?? "" });
    if (res.status >= 400) {
      const err = new Error(res.json?.error?.message || `HTTP ${res.status}`);
      err.status = res.status; err.code = res.json?.error?.code; err.data = res.json;
      throw err;
    }
    return res.json;
  };
  const out = await createNoteWithFallback(createViaApi);
  assert.equal(out.titleUsed, "Untitled note 2");
  assert.equal(out.attempts, 2);
  assert.ok(out.note?.id);
  console.log("backend fallback creates Untitled note 2: OK", out.note.id);

  // Live title collision case
  r = await j(base, "POST", "/api/notes", { title: "Blocker Live", body: "" });
  assert.equal(r.status, 201);
  r = await j(base, "POST", "/api/notes", { title: "Blocker Live", body: "" });
  assert.equal(r.status, 409);
  assert.ok(["duplicate_title", "alias_conflict"].includes(r.json?.error?.code));
  const out2 = await createNoteWithFallback((i) => createViaApi(i), { baseTitle: "Blocker Live", maxAttempts: 5 });
  assert.equal(out2.titleUsed, "Blocker Live 2");
  console.log("backend live-title collision fallback: OK");

  // Multiple collisions via API
  r = await j(base, "POST", "/api/notes", { title: "Multi", body: "" }); assert.equal(r.status, 201);
  r = await j(base, "POST", "/api/notes", { title: "Multi 2", body: "" }); assert.equal(r.status, 201);
  r = await j(base, "POST", "/api/notes", { title: "Multi 3", body: "" }); assert.equal(r.status, 201);
  const out3 = await createNoteWithFallback((i) => createViaApi(i), { baseTitle: "Multi", maxAttempts: 10 });
  assert.equal(out3.titleUsed, "Multi 4");
  console.log("backend multiple collisions fallback: OK");

  // Exhaustion with real conflicts
  await assert.rejects(async () => createNoteWithFallback((i) => createViaApi(i), { baseTitle: "Multi", maxAttempts: 2 }),
    (e) => e && e.code === "untitled_fallback_exhausted");
  console.log("backend exhaustion: OK");

  // Existing alias/owner still unchanged after all operations
  const db2 = new Database(path.join(tempDir, "archive.db"), { readOnly: true });
  const alias2 = db2.prepare("SELECT alias,note_id,display_title FROM note_aliases WHERE alias='untitled note'").get();
  assert.equal(alias2.alias, "untitled note");
  assert.equal(alias2.note_id, seedId);
  assert.equal(alias2.display_title, "Untitled note");
  const owner2 = db2.prepare("SELECT id,title,trashed_at,version FROM notes WHERE id=?").get(seedId);
  assert.equal(owner2.title, "Renamed Seed Owner");
  assert.equal(owner2.trashed_at, null);
  assert.equal(owner2.version, seedV2); // untouched since rename
  db2.close();
  console.log("existing alias/owner unchanged: OK");
}

async function main() {
  await testFallbackLogic();

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "archive-newnote-fallback-"));
  const dbPath = path.join(tempDir, "archive.db");
  const mediaDir = path.join(tempDir, "media");
  const migrate = spawnSync(process.execPath, ["scripts/migrate.cjs"], {
    cwd: root, env: { ...process.env, ARCHIVE_DB_PATH: dbPath, ARCHIVE_MEDIA_DIR: mediaDir }, encoding: "utf8",
  });
  if (migrate.status !== 0) {
    fs.rmSync(tempDir, { recursive: true, force: true });
    throw new Error("migrate failed: " + (migrate.stderr || migrate.stdout));
  }

  const port = 13395;
  const base = `http://127.0.0.1:${port}`;
  const srv = spawn(process.execPath, ["--experimental-strip-types", path.join(root, "server", "src", "index.ts")], {
    cwd: root,
    env: { ...process.env, ARCHIVE_DB_PATH: dbPath, ARCHIVE_MEDIA_DIR: mediaDir, PORT: String(port), HOST: "127.0.0.1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = ""; srv.stdout.on("data", d => out += d); srv.stderr.on("data", d => out += d);
  const stop = async () => {
    try {
      if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(srv.pid), "/T", "/F"], { stdio: "ignore" });
      else srv.kill("SIGTERM");
    } catch {}
  };
  try {
    let ready = false;
    for (let i = 0; i < 120; i++) {
      await sleep(250);
      try { const h = await j(base, "GET", "/api/health"); if (h.status === 200) { ready = true; break; } } catch {}
      if (srv.exitCode != null) throw new Error("server exited: " + srv.exitCode + "\n" + out);
    }
    if (!ready) throw new Error("server not ready\n" + out);
    await runBackendAssertions(base, tempDir);
    console.log("\nNEW NOTE FALLBACK M5-D TEST: PASS");
  } finally {
    await stop();
    await sleep(300);
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
