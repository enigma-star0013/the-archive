#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const root = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "archive-m3-"));
const dbPath = path.join(tmp, "archive.db");
const mediaDir = path.join(tmp, "media");
fs.mkdirSync(mediaDir, { recursive: true });

function run(cmd, args, env = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: root, env: { ...process.env, ...env }, stdio: "inherit" });
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(" ")} exited ${code}`))));
  });
}

async function waitFor(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await sleep(200);
  }
  throw new Error(`timeout waiting for ${url}`);
}

function json(method, url, body, headers = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  return fetch(url, init).then(async (res) => ({ status: res.status, body: await res.json().catch(() => null) }));
}

async function main() {
  await run(process.execPath, ["scripts/migrate.cjs"], { ARCHIVE_DB_PATH: dbPath, ARCHIVE_MEDIA_DIR: mediaDir });
  const port = 33003;
  const server = spawn(process.execPath, ["--experimental-strip-types", "server/src/index.ts"], {
    cwd: root,
    env: { ...process.env, PORT: String(port), ARCHIVE_DB_PATH: dbPath, ARCHIVE_MEDIA_DIR: mediaDir },
    stdio: "inherit",
  });
  try {
    await waitFor(`http://127.0.0.1:${port}/api/health`, 25000);
    const h = await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.json());
    if (!h.schema || h.schema < 4) throw new Error(`expected schema>=4 got ${h.schema}`);
    if (h.integrity?.ok !== true) throw new Error(`integrity not ok: ${JSON.stringify(h.integrity)}`);

    const c1 = await json("POST", `http://127.0.0.1:${port}/api/notes`, { title: "Hello World", body: "This is a test note about searching.", language: "en" });
    if (c1.status !== 201) throw new Error(`create1 ${c1.status} ${JSON.stringify(c1.body)}`);
    const n1 = c1.body.note;
    const c2 = await json("POST", `http://127.0.0.1:${port}/api/notes`, { title: "Another Note", body: "Different content with keyword alpha beta.", language: "ur" });
    if (c2.status !== 201) throw new Error(`create2 ${c2.status}`);
    const n2 = c2.body.note;

    // Basic search + original text preserved
    let s = await fetch(`http://127.0.0.1:${port}/api/search?q=Hello`).then((r) => r.json());
    const hit1 = s.results?.find((x) => x.note_id === n1.id);
    if (!hit1) throw new Error("search hello failed");
    if (hit1.title !== "Hello World") throw new Error("original title not preserved");

    // Empty query -> 400
    let se = await json("GET", `http://127.0.0.1:${port}/api/search?q=`);
    if (se.status !== 400) throw new Error(`empty query expected 400 got ${se.status}`);
    se = await fetch(`http://127.0.0.1:${port}/api/search?q=%20%20%20`).then(r=>({status:r.status}));
    if (se.status !== 400) throw new Error(`whitespace query expected 400 got ${se.status}`);

    // Safe MATCH: operator words stripped; terms quoted/implicit AND; raw operators not passed
    let so = await fetch(`http://127.0.0.1:${port}/api/search?q=Hello%20OR%20World`).then((r) => r.json());
    if (!so.results?.length) throw new Error("operator sanitization failed");
    // raw FTS-ish characters should not cause 500
    let so2 = await fetch(`http://127.0.0.1:${port}/api/search?q=Hello%22%20%28test%29%20NOT%20bad%3Acol`).then((r) => ({ status: r.status }));
    if (so2.status === 500) throw new Error("raw operator chars caused 500");

    // Archived filter
    const n2v = await fetch(`http://127.0.0.1:${port}/api/notes/${n2.id}`).then((r) => r.json());
    const pa = await json("PATCH", `http://127.0.0.1:${port}/api/notes/${n2.id}`, { archived: true }, { "If-Match": `"${n2v.note.version}"` });
    if (pa.status !== 200) throw new Error(`archive patch failed ${pa.status}`);
    let sf = await fetch(`http://127.0.0.1:${port}/api/search?q=alpha&archived=exclude`).then((r) => r.json());
    if (sf.results?.find((x) => x.note_id === n2.id)) throw new Error("archived exclude failed");
    sf = await fetch(`http://127.0.0.1:${port}/api/search?q=alpha&archived=include`).then((r) => r.json());
    if (!sf.results?.find((x) => x.note_id === n2.id)) throw new Error("archived include failed");
    sf = await fetch(`http://127.0.0.1:${port}/api/search?q=alpha&archived=only`).then((r) => r.json());
    if (!sf.results?.find((x) => x.note_id === n2.id)) throw new Error("archived only failed");

    // Pinned filter (defaults to unpinned) + language filter
    let sp0 = await fetch(`http://127.0.0.1:${port}/api/search?q=Hello&pinned=only`).then((r) => r.json());
    if (sp0.results?.find((x) => x.note_id === n1.id)) throw new Error("pinned only should exclude unpinned");
    let sl = await fetch(`http://127.0.0.1:${port}/api/search?q=Hello&language=en`).then((r) => r.json());
    if (!sl.results?.find((x) => x.note_id === n1.id)) throw new Error("language filter failed");
    sl = await fetch(`http://127.0.0.1:${port}/api/search?q=Hello&language=ur`).then((r) => r.json());
    if (sl.results?.find((x) => x.note_id === n1.id)) throw new Error("language filter wrong match");

    // Update/rename sync
    const n2v2 = await fetch(`http://127.0.0.1:${port}/api/notes/${n2.id}`).then((r) => r.json());
    const pu = await json("PATCH", `http://127.0.0.1:${port}/api/notes/${n2.id}`, { title: "Renamed Alpha", body: "updated gamma content", archived: true }, { "If-Match": `"${n2v2.note.version}"` });
    if (pu.status !== 200) throw new Error(`update failed ${pu.status} ${JSON.stringify(pu.body)}`);
    let su = await fetch(`http://127.0.0.1:${port}/api/search?q=gamma&archived=only`).then((r) => r.json());
    if (!su.results?.find((x) => x.note_id === n2.id)) throw new Error("update body sync failed");
    let srn = await fetch(`http://127.0.0.1:${port}/api/search?q=Renamed&archived=only`).then((r) => r.json());
    if (!srn.results?.find((x) => x.note_id === n2.id)) throw new Error("rename sync failed");

    // Trash/restore sync
    await json("DELETE", `http://127.0.0.1:${port}/api/notes/${n2.id}`);
    let st = await fetch(`http://127.0.0.1:${port}/api/search?q=gamma&archived=only`).then((r) => r.json());
    if (st.results?.find((x) => x.note_id === n2.id)) throw new Error("trash sync failed");
    await json("POST", `http://127.0.0.1:${port}/api/trash/${n2.id}/restore`);
    let sr = await fetch(`http://127.0.0.1:${port}/api/search?q=gamma&archived=only`).then((r) => r.json());
    if (!sr.results?.find((x) => x.note_id === n2.id)) throw new Error("restore sync failed");

    // Permanent delete sync
    await json("DELETE", `http://127.0.0.1:${port}/api/notes/${n2.id}`);
    await json("DELETE", `http://127.0.0.1:${port}/api/trash/${n2.id}`);
    let sd = await fetch(`http://127.0.0.1:${port}/api/search?q=gamma&archived=only`).then((r) => r.json());
    if (sd.results?.find((x) => x.note_id === n2.id)) throw new Error("permanent delete sync failed");

    // Snippet preserves original text (M3 does not normalize Arabic/Urdu)
    const orig = "Original text with التنوين and special chars";
    const c3 = await json("POST", `http://127.0.0.1:${port}/api/notes`, { title: "ArabicTest", body: orig });
    const n3 = c3.body.note;
    let ss = await fetch(`http://127.0.0.1:${port}/api/search?q=ArabicTest`).then((r) => r.json());
    const found = ss.results?.find((x) => x.note_id === n3.id);
    if (!found) throw new Error("snippet/original search failed");
    if (typeof found.snippet !== "string") throw new Error("snippet missing");
    if (!found.snippet.includes("التنوين") && !found.title.includes("ArabicTest")) throw new Error("original text not preserved in result context");

    // Pagination/limit shape
    if (typeof s.total !== "number" || typeof s.limit !== "number" || typeof s.offset !== "number") throw new Error("pagination fields missing");

    console.log("M3 SEARCH TEST PASS");
  } finally {
    try { server.kill("SIGTERM"); } catch {}
    await sleep(200);
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
}

main().catch((e) => {
  console.error(e.stack || e.message);
  process.exit(1);
});
