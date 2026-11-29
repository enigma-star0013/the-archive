/**
 * M2 API acceptance (ISOLATED by default). Verifies wikilinks, aliases/backlinks,
 * unresolved resolution, rename/trash/restore behavior. Uses a fresh temp DB+media;
 * NEVER targets real data/archive.db or manual notes.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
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

function patch(base, id, version, patchBody) {
  return j(base, "PATCH", `/api/notes/${id}`, patchBody, { "If-Match": `"${version}"` });
}

async function runAssertions(base, dbPath) {
  const run = crypto.randomUUID().slice(0, 8);
  const T = (s) => `M2 ${run} ${s}`;

  let r = await j(base, "GET", "/api/health");
  assert.equal(r.status, 200);
  assert.ok(r.json.schema >= 3, `M2 schema should be >=3, got ${r.json.schema}`);
  assert.equal(r.json.integrity.ok, true);
  assert.equal(r.json.backup?.status, "not_tracked");
  console.log("1. schema=3, integrity ok, backup not_tracked: OK");

  // Create target and source with wikilinks (multiple, case-insensitive, unresolved)
  r = await j(base, "POST", "/api/notes", { title: T("Alpha Note"), body: "alpha body" });
  assert.equal(r.status, 201);
  const alpha = r.json.note;

  const sourceBody = `See [[${T("Alpha Note")}]] and [[${T("alpha note")}]] and [[${T("Missing")}]] and [[${T("Alpha Note")}]] again.\n\nUnchanged markdown **bold**.`;
  r = await j(base, "POST", "/api/notes", { title: T("Source"), body: sourceBody });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const source = r.json.note;
  assert.equal(source.body, sourceBody, "original wikilink syntax preserved in stored source");
  console.log("2. create with wikilinks, source preserved: OK");

  r = await j(base, "GET", `/api/notes/${source.id}`);
  assert.equal(r.status, 200);
  const s = r.json.note;
  const resolvedToAlpha = (s.outgoingLinks || []).filter(l => l.target_note_id === alpha.id && l.target_live === 1);
  assert.ok(resolvedToAlpha.length >= 2, "case-insensitive/multiple refs to Alpha should resolve");
  const unresolved = (s.unresolvedLinks || []).filter(l => l.raw_target === T("Missing"));
  assert.equal(unresolved.length, 1, "Missing should be unresolved with original target");
  assert.equal(unresolved[0].raw_target, T("Missing"));
  console.log("3. case-insensitive resolve + multiple + unresolved visible: OK");

  r = await j(base, "GET", `/api/notes/${alpha.id}`);
  assert.equal(r.status, 200);
  const b = r.json.note.backlinks || [];
  assert.ok(b.some(x => x.id === source.id && x.title === T("Source")), "backlink from source present");
  console.log("4. backlinks show referencing note: OK");

  // Honest empty state
  r = await j(base, "GET", `/api/notes/${source.id}`);
  assert.deepEqual(r.json.note.backlinks, [], "source has no backlinks");
  console.log("5. honest empty backlinks state: OK");

  // Repeated save - no duplicate/inconsistent link records
  const before = (await j(base, "GET", `/api/notes/${source.id}`)).json.note.outgoingLinks.length;
  r = await patch(base, source.id, s.version, { body: sourceBody });
  assert.equal(r.status, 200);
  const after = (await j(base, "GET", `/api/notes/${source.id}`)).json.note.outgoingLinks.length;
  assert.equal(after, before, "repeated save should not duplicate link records");
  const sourceV = r.json.note.version;
  console.log("6. repeated save no duplicate links: OK (count=" + after + ")");

  // Create matching note resolves previously unresolved
  r = await j(base, "POST", "/api/notes", { title: T("Missing"), body: "now exists" });
  assert.equal(r.status, 201);
  const missing = r.json.note;
  r = await j(base, "GET", `/api/notes/${source.id}`);
  const unresolvedAfterCreate = (r.json.note.unresolvedLinks || []).filter(l => l.raw_target === T("Missing"));
  assert.equal(unresolvedAfterCreate.length, 0, "created matching note should resolve previously unresolved");
  const resolvedMissing = (r.json.note.outgoingLinks || []).filter(l => l.target_note_id === missing.id);
  assert.ok(resolvedMissing.length >= 1);
  console.log("7. create matching title resolves previously unresolved: OK");

  // Rename Alpha -> Alpha Prime; old wikilinks still resolve via alias
  r = await patch(base, alpha.id, alpha.version, { title: T("Alpha Prime") });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const alphaPrime = r.json.note;
  assert.equal(alphaPrime.title, T("Alpha Prime"));

  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const alias = db.prepare(`SELECT alias, note_id, display_title FROM note_aliases WHERE note_id=?`).all(alpha.id);
    assert.ok(alias.length >= 1, "rename should preserve previous title as alias");
    const hasOld = alias.some(a => String(a.display_title).toLowerCase() === T("Alpha Note").toLowerCase());
    assert.ok(hasOld, "alias display_title should preserve old title");
  } finally { db.close(); }
  console.log("8. rename preserves previous title as alias: OK");

  r = await j(base, "GET", `/api/notes/${source.id}`);
  const stillResolved = (r.json.note.outgoingLinks || []).filter(l => [T("Alpha Note"), T("alpha note")].map(x=>x.toLowerCase()).includes(String(l.raw_target).toLowerCase()));
  assert.ok(stillResolved.every(l => l.target_note_id === alpha.id), "old-title wikilinks must keep resolving via alias");
  assert.ok(stillResolved.every(l => l.target_live === 1));
  console.log("9. old wikilinks resolve via alias after rename: OK");

  // New link to current title resolves
  r = await patch(base, source.id, (await j(base,"GET",`/api/notes/${source.id}`)).json.note.version, { body: sourceBody + `\n[[${T("Alpha Prime")}]]` });
  assert.equal(r.status, 200);
  r = await j(base, "GET", `/api/notes/${source.id}`);
  assert.ok((r.json.note.outgoingLinks||[]).some(l => l.raw_target === T("Alpha Prime") && l.target_note_id === alpha.id));
  console.log("10. new link to current title resolves: OK");

  // Alias conflict: rename another note to old alias title (owned by Alpha) -> 409 explicit, no reassignment
  r = await j(base, "POST", "/api/notes", { title: T("Other"), body: "x" });
  assert.equal(r.status, 201);
  const other = r.json.note;
  r = await patch(base, other.id, other.version, { title: T("Alpha Note") });
  assert.equal(r.status, 409, "alias conflict should be rejected: " + JSON.stringify(r.json));
  assert.match(String(r.json.error?.code || r.json.error?.message), /alias|conflict|duplicate/i);
  // verify alias still points to alpha
  {
    const db2 = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const row = db2.prepare(`SELECT note_id FROM note_aliases WHERE alias=?`).get(T("Alpha Note").toLowerCase());
      assert.equal(row?.note_id, alpha.id, "alias must not be reassigned");
    } finally { db2.close(); }
  }
  console.log("11. alias conflict rejected, no reassignment: OK (" + r.json.error?.code + ")");

  // Trash target: references must not point to invalid live note / must become unresolved
  r = await j(base, "DELETE", `/api/notes/${alpha.id}`);
  assert.equal(r.status, 200);
  r = await j(base, "GET", `/api/notes/${source.id}`);
  const alphaRefs = (r.json.note.outgoingLinks||[]).filter(l => String(l.raw_target).toLowerCase().includes("alpha"));
  assert.ok(alphaRefs.length > 0, "references to trashed target remain in source");
  assert.ok(alphaRefs.every(l => l.target_live !== 1), "trashed target must not resolve as live");
  const unres = (r.json.note.unresolvedLinks||[]).map(x=>x.raw_target.toLowerCase());
  assert.ok(unres.some(t => t.includes("alpha")), "trashed target appears unresolved/honest");
  console.log("12. trashed target not live, references preserved/unresolved: OK");

  // Backlinks affected by source trash/restore
  r = await j(base, "POST", `/api/trash/${alpha.id}/restore`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await j(base, "GET", `/api/notes/${alpha.id}`);
  assert.ok((r.json.note.backlinks||[]).some(b => b.id === source.id), "restored target has backlinks");
  await j(base, "DELETE", `/api/notes/${source.id}`);
  r = await j(base, "GET", `/api/notes/${alpha.id}`);
  assert.ok(!(r.json.note.backlinks||[]).some(b => b.id === source.id), "trashed source removed from backlinks");
  await j(base, "POST", `/api/trash/${source.id}/restore`);
  r = await j(base, "GET", `/api/notes/${alpha.id}`);
  assert.ok((r.json.note.backlinks||[]).some(b => b.id === source.id), "restored source reappears in backlinks");
  console.log("13. target restore + source trash/restore update backlinks: OK");

  // Restore target makes alpha refs resolve again
  // (alpha was restored above)
  r = await j(base, "GET", `/api/notes/${source.id}`);
  const alphaRefsLive = (r.json.note.outgoingLinks||[]).filter(l => String(l.raw_target).toLowerCase().includes("alpha"));
  assert.ok(alphaRefsLive.some(l => l.target_live === 1 && l.target_note_id === alpha.id));
  console.log("14. restored target resolution restored: OK");

  // Cleanup
  for (const id of [source.id, alpha.id, missing.id, other.id]) { await j(base, "DELETE", `/api/notes/${id}`); await j(base, "DELETE", `/api/trash/${id}`); }
  r = await j(base, "GET", "/api/integrity"); assert.equal(r.json.ok, true);
  console.log("Final integrity: OK");
  console.log("\nM2 API ACCEPTANCE: PASS");
}

async function waitForHealth(base, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try { const r = await fetch(base + "/api/health"); if (r.ok) return; } catch {}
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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "the-archive-m2test-"));
  const dbPath = path.join(tmp, "archive.db");
  const mediaDir = path.join(tmp, "media");
  fs.mkdirSync(mediaDir, { recursive: true }); fs.writeFileSync(dbPath, "");
  const mig = spawnSync(process.execPath, [path.join(root, "scripts", "migrate.cjs")], { cwd: root, env: { ...process.env, ARCHIVE_DB_PATH: dbPath }, encoding: "utf8" });
  if (mig.status !== 0) { console.error(mig.stdout); console.error(mig.stderr); throw new Error("migrate failed: " + mig.status); }
  const port = 3400 + Math.floor(Math.random() * 400);
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["--experimental-strip-types", path.join(root, "server", "src", "index.ts")], { cwd: root, env: { ...process.env, PORT: String(port), ARCHIVE_DB_PATH: dbPath, ARCHIVE_MEDIA_DIR: mediaDir }, stdio: ["ignore","pipe","pipe"] });
  let out=""; child.stdout.on("data",d=>out+=d); child.stderr.on("data",d=>out+=d);
  try {
    await waitForHealth(base);
    console.log("[isolated] temp DB:", dbPath);
    console.log("[isolated] server:", base);
    await runAssertions(base, dbPath);
  } finally { killTree(child); try { fs.rmSync(tmp,{recursive:true,force:true}); } catch {} }
}
runIsolated().catch(e => { console.error(e.stack || e); process.exit(1); });
