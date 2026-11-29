#!/usr/bin/env node
// M5-B isolated test: Arabic/Urdu search normalization (no live DB).
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process'; import { setTimeout as sleep } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';

const root = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-m5b-'));
const dbPath = path.join(tmp, 'archive.db');
const mediaDir = path.join(tmp, 'media');
fs.mkdirSync(mediaDir, { recursive: true });

function assert(cond, msg) { if (!cond) throw new Error(msg); }
function run(cmd, args, env = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: root, env: { ...process.env, ...env }, stdio: 'inherit' });
    p.on('error', reject); p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(' ')} exited ${code}`))));
  });
}
async function waitFor(url, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) { try { const r = await fetch(url); if (r.ok) return; } catch {} await sleep(200); }
  throw new Error(`timeout waiting for ${url}`);
}
function json(method, url, body, headers = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
  return fetch(url, init).then(async (res) => ({ status: res.status, body: await res.json().catch(() => null) }));
}

async function main() {
  // --- A. Normalization rules (exact, no blanket NFKC, English unchanged) ---
  const { normalizeSearchText } = await import(pathToFileURL(path.join(root, 'server/src/lib/searchNormalize.ts')).href);
  const normCases = [
    ['مَرْحَبًاـــ', 'مرحبا', 'harakat+tatweel'],
    ['أحمد إيمان آمن', 'احمد ايمان امن', 'alef variants'],
    ['على مدرسة', 'علي مدرسه', 'alef maksura/teh marbuta'],
    ['می\u200Cخواهم', 'میخواهم', 'ZWNJ'],
    ['Archive أرشيف v2', 'Archive ارشيف v2', 'mixed English preserved'],
    ['كِتَابٌ', 'كتاب', 'tashkeel'],
    ['كِتَابٰ', 'كتاب', 'dagger alef'],
    ['Hello World', 'Hello World', 'English unchanged'],
    ['abc123 XYZ?!', 'abc123 XYZ?!', 'ASCII/punct unchanged'],
  ];
  for (const [a,b,label] of normCases) { const g = normalizeSearchText(a); assert(g===b, `norm ${label}: ${JSON.stringify(a)} => ${JSON.stringify(g)} expected ${JSON.stringify(b)}`); }
  assert(normalizeSearchText('x\u0610y') === 'x\u0610y', 'unlisted mark preserved');
  console.log('A. normalization rules PASS', normCases.map(c=>`${c[2]}: ${JSON.stringify(c[0])}->${JSON.stringify(c[1])}`).join(' | '));

  // --- B. Staged rebuild safety on isolated copy (direct) ---
  const { rebuildSearchIndex } = await import(pathToFileURL(path.join(root, 'server/src/repositories/searchRepo.ts')).href);
  const bdbp = path.join(tmp, 'b.db');
  const bdb = new DatabaseSync(bdbp);
  bdb.exec(`CREATE TABLE notes(id TEXT PRIMARY KEY,title TEXT,body TEXT,excerpt TEXT,slug TEXT,language TEXT,pinned INTEGER,archived INTEGER,trashed_at TEXT,version INTEGER,word_count INTEGER,created_at TEXT,updated_at TEXT);`);
  bdb.exec(`CREATE VIRTUAL TABLE notes_fts USING fts5(note_id UNINDEXED,title,body,tokenize='unicode61');`);
  bdb.exec(`INSERT INTO notes VALUES ('n1','Hello','english',NULL,'hello',NULL,0,0,NULL,1,1,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z'),('n2','مرحبا','عربي',NULL,'ar',NULL,0,0,NULL,1,1,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z');`);
  bdb.exec(`INSERT INTO notes_fts(note_id,title,body) VALUES ('n1','old','old'),('n2','old2','old2')`);
  const before = bdb.prepare('SELECT note_id,title FROM notes_fts ORDER BY note_id').all();
  const failRes = rebuildSearchIndex(bdb, { preCommitMatchChecks: [() => false] });
  assert(failRes.ok === false && failRes.committed === false && failRes.rolledBack === true, `deliberate fail result ${JSON.stringify(failRes)}`);
  assert(String(failRes.error).includes('PRE_COMMIT_VALIDATION_FAILED'), `fail error ${failRes.error}`);
  const afterFail = bdb.prepare('SELECT note_id,title FROM notes_fts ORDER BY note_id').all();
  assert(JSON.stringify(afterFail) === JSON.stringify(before), `previous index not preserved: ${JSON.stringify(afterFail)} vs ${JSON.stringify(before)}`);
  console.log('B1. deliberate pre-commit validation failure + rollback preserves previous index PASS', JSON.stringify({error:failRes.error,liveAfter:afterFail.length,preserved:true}));
  const ok1 = rebuildSearchIndex(bdb); assert(ok1.ok && ok1.committed, `ok1 ${JSON.stringify(ok1)}`);
  const s1 = bdb.prepare('SELECT note_id,title,body FROM notes_fts ORDER BY note_id').all();
  const ok2 = rebuildSearchIndex(bdb); assert(ok2.ok && ok2.committed, `ok2 ${JSON.stringify(ok2)}`);
  const s2 = bdb.prepare('SELECT note_id,title,body FROM notes_fts ORDER BY note_id').all();
  assert(JSON.stringify(s1) === JSON.stringify(s2), 'idempotent rebuild not identical');
  assert(s1.length === 2, 'rebuild count');
  bdb.close();
  console.log('B2. staged rebuild idempotent identical results PASS');

  // --- C. API-level behavior on isolated temp DB (spawn server) ---
  await run(process.execPath, ['scripts/migrate.cjs'], { ARCHIVE_DB_PATH: dbPath, ARCHIVE_MEDIA_DIR: mediaDir });
  const port = 33105;
  const server = spawn(process.execPath, ['--experimental-strip-types', 'server/src/index.ts'], {
    cwd: root, env: { ...process.env, PORT: String(port), ARCHIVE_DB_PATH: dbPath, ARCHIVE_MEDIA_DIR: mediaDir }, stdio: 'inherit',
  });
  try {
    await waitFor(`http://127.0.0.1:${port}/api/health`, 30000);
    const arOrigTitle = 'مَرْحَبًا'; const arOrigBody = 'هذا نَصٌّ مع التنوين';
    const cAr = await json('POST', `http://127.0.0.1:${port}/api/notes`, { title: arOrigTitle, body: arOrigBody, language: 'ar' });
    assert(cAr.status===201, `create ar ${cAr.status} ${JSON.stringify(cAr.body)}`);
    assert(cAr.body.note.title === arOrigTitle && cAr.body.note.body === arOrigBody, 'original Arabic content not preserved on create');
    let s = await fetch(`http://127.0.0.1:${port}/api/search?q=${encodeURIComponent('مرحبا')}`).then(r=>r.json());
    let hit = s.results?.find(x=>x.note_id===cAr.body.note.id);
    assert(hit, `Arabic normalized query did not find diacritized note: ${JSON.stringify(s)}`);
    assert(hit.title === arOrigTitle, 'search result title not original');
    assert(typeof hit.snippet === 'string' && hit.snippet.length > 0, `raw snippet missing: ${hit.snippet}`);

    const urBody = 'می\u200Cخواهم ایک نوٹ';
    const cUr = await json('POST', `http://127.0.0.1:${port}/api/notes`, { title: 'UrduNote', body: urBody, language: 'ur' });
    assert(cUr.status===201, 'create ur'); assert(cUr.body.note.body === urBody, 'original Urdu body not preserved');
    s = await fetch(`http://127.0.0.1:${port}/api/search?q=${encodeURIComponent('میخواهم')}`).then(r=>r.json());
    assert(s.results?.find(x=>x.note_id===cUr.body.note.id), 'Urdu ZWNJ-normalized query failed');
    s = await fetch(`http://127.0.0.1:${port}/api/search?q=${encodeURIComponent('می\u200Cخواهم')}`).then(r=>r.json());
    assert(s.results?.find(x=>x.note_id===cUr.body.note.id), 'Urdu query containing ZWNJ failed');

    const cMix = await json('POST', `http://127.0.0.1:${port}/api/notes`, { title: 'Archive أرشِيف', body: 'English and عربي mixed' });
    assert(cMix.status===201, 'create mix');
    s = await fetch(`http://127.0.0.1:${port}/api/search?q=${encodeURIComponent('ارشيف')}`).then(r=>r.json());
    assert(s.results?.find(x=>x.note_id===cMix.body.note.id), 'mixed normalized query failed');
    s = await fetch(`http://127.0.0.1:${port}/api/search?q=English`).then(r=>r.json());
    assert(s.results?.find(x=>x.note_id===cMix.body.note.id), 'English in mixed content failed');

    const cEn = await json('POST', `http://127.0.0.1:${port}/api/notes`, { title: 'Hello World', body: 'test note about searching', language: 'en' });
    assert(cEn.status===201, 'create en');
    s = await fetch(`http://127.0.0.1:${port}/api/search?q=Hello`).then(r=>r.json());
    assert(s.results?.find(x=>x.note_id===cEn.body.note.id && x.title==='Hello World'), 'English search/regression');
    assert(typeof s.total==='number' && typeof s.limit==='number' && typeof s.offset==='number', 'pagination fields');
    let se = await json('GET', `http://127.0.0.1:${port}/api/search?q=`); assert(se.status===400, 'empty 400');
    se = await fetch(`http://127.0.0.1:${port}/api/search?q=%20%20`).then(r=>({status:r.status})); assert(se.status===400, 'ws 400');
    let so = await fetch(`http://127.0.0.1:${port}/api/search?q=Hello%20OR%20World`).then(r=>r.json()); assert(so.results?.length, 'operator sanitization');
    let so2 = await fetch(`http://127.0.0.1:${port}/api/search?q=Hello%22%20%28test%29%20NOT%20bad%3Acol`).then(r=>({status:r.status})); assert(so2.status!==500, 'raw chars 500');

    const nId = cEn.body.note.id;
    let nv = await fetch(`http://127.0.0.1:${port}/api/notes/${nId}`).then(r=>r.json());
    let pu = await json('PATCH', `http://127.0.0.1:${port}/api/notes/${nId}`, { title: 'Renamed Hello', body: 'updated gamma content' }, { 'If-Match': `"${nv.note.version}"` });
    assert(pu.status===200, `update ${pu.status}`);
    s = await fetch(`http://127.0.0.1:${port}/api/search?q=Renamed`).then(r=>r.json()); assert(s.results?.find(x=>x.note_id===nId), 'rename sync');
    s = await fetch(`http://127.0.0.1:${port}/api/search?q=gamma`).then(r=>r.json()); assert(s.results?.find(x=>x.note_id===nId), 'edit sync');
    await json('DELETE', `http://127.0.0.1:${port}/api/notes/${nId}`);
    s = await fetch(`http://127.0.0.1:${port}/api/search?q=gamma`).then(r=>r.json()); assert(!s.results?.find(x=>x.note_id===nId), 'trash sync/stale');
    await json('POST', `http://127.0.0.1:${port}/api/trash/${nId}/restore`);
    s = await fetch(`http://127.0.0.1:${port}/api/search?q=gamma`).then(r=>r.json()); assert(s.results?.find(x=>x.note_id===nId), 'restore sync');
    await json('DELETE', `http://127.0.0.1:${port}/api/notes/${nId}`);
    await json('DELETE', `http://127.0.0.1:${port}/api/trash/${nId}`);
    s = await fetch(`http://127.0.0.1:${port}/api/search?q=gamma`).then(r=>r.json()); assert(!s.results?.find(x=>x.note_id===nId), 'permanent delete sync/stale');

    const cF = await json('POST', `http://127.0.0.1:${port}/api/notes`, { title: 'Filterable', body: 'keyword zigzag', language: 'ur' });
    const fv = await fetch(`http://127.0.0.1:${port}/api/notes/${cF.body.note.id}`).then(r=>r.json());
    await json('PATCH', `http://127.0.0.1:${port}/api/notes/${cF.body.note.id}`, { archived: true }, { 'If-Match': `"${fv.note.version}"` });
    s = await fetch(`http://127.0.0.1:${port}/api/search?q=zigzag&archived=exclude`).then(r=>r.json()); assert(!s.results?.find(x=>x.note_id===cF.body.note.id), 'archived exclude');
    s = await fetch(`http://127.0.0.1:${port}/api/search?q=zigzag&archived=only`).then(r=>r.json()); assert(s.results?.find(x=>x.note_id===cF.body.note.id), 'archived only');
    s = await fetch(`http://127.0.0.1:${port}/api/search?q=zigzag&archived=only&language=ur`).then(r=>r.json()); assert(s.results?.find(x=>x.note_id===cF.body.note.id), 'language filter');
    s = await fetch(`http://127.0.0.1:${port}/api/search?q=zigzag&archived=only&language=en`).then(r=>r.json()); assert(!s.results?.find(x=>x.note_id===cF.body.note.id), 'language negative');

    const fv2 = await fetch(`http://127.0.0.1:${port}/api/notes/${cF.body.note.id}`).then(r=>r.json());
    await json('PATCH', `http://127.0.0.1:${port}/api/notes/${cF.body.note.id}`, { body: 'keyword zigzag again' }, { 'If-Match': `"${fv2.note.version}"` });
    s = await fetch(`http://127.0.0.1:${port}/api/search?q=zigzag&archived=only`).then(r=>r.json());
    assert(s.results.filter(x=>x.note_id===cF.body.note.id).length===1, 'stale/duplicate FTS row');

    console.log('M5B SEARCH NORMALIZATION TEST: PASS');
  } finally {
    try { server.kill('SIGTERM'); } catch {}
    await sleep(300);
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
}
main().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
