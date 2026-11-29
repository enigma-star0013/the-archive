import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const imp = (p) => import(pathToFileURL(p).href);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ta-media-d-'));
const dataDir = path.join(tmp, 'data');
const dbDir = path.join(dataDir, 'db');
const mediaDir = path.join(dataDir, 'media');
const dbPath = path.join(dbDir, 'archive.db');
fs.mkdirSync(dbDir, { recursive: true });
fs.mkdirSync(path.join(mediaDir, 'staging'), { recursive: true });
fs.mkdirSync(path.join(mediaDir, 'quarantine'), { recursive: true });
fs.mkdirSync(path.join(mediaDir, 'cas'), { recursive: true });

const mig = spawnSync(process.execPath, [path.join(root, 'scripts/migrate.cjs')], {
  cwd: root, env: { ...process.env, ARCHIVE_DB_PATH: dbPath, ARCHIVE_MEDIA_DIR: mediaDir }, encoding: 'utf8'
});
if (mig.status !== 0) { console.error(mig.stdout, mig.stderr); throw new Error('migrate failed'); }

const port = 33119;
const srv = spawn(process.execPath, ['--experimental-strip-types', path.join(root, 'server/src/index.ts')], {
  cwd: root,
  env: { ...process.env, PORT: String(port), ARCHIVE_DB_PATH: dbPath, ARCHIVE_MEDIA_DIR: mediaDir, NODE_ENV: 'test' },
  stdio: ['ignore','pipe','pipe']
});
let out=''; srv.stdout.on('data',d=>out+=d); srv.stderr.on('data',d=>out+=d);
const base = `http://127.0.0.1:${port}`;
async function ready() { for (let i=0;i<80;i++){ try{ const r=await fetch(base+'/api/notes'); if(r.ok||r.status<500) return; }catch{} await sleep(120);} throw new Error('server not ready: '+out); }
function assert(c,m){ if(!c) throw new Error(m); }
async function j(method,p,body,headers={}){ const r=await fetch(base+p,{method,headers:{'content-type':'application/json',...headers},body:body===undefined?undefined:JSON.stringify(body)}); const t=await r.text(); let d; try{d=JSON.parse(t)}catch{d=t} return {status:r.status,data:d,headers:r.headers}; }

const PNG1 = Buffer.from([
  137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,1,0,0,0,1,8,2,0,0,0,144,119,83,222,0,0,0,12,73,68,65,84,8,215,99,248,207,192,0,0,3,1,1,0,24,221,142,175,0,0,0,0,73,69,78,68,174,66,96,130
]);

try {
  await ready();
  const up1 = await j('POST','/api/media/images',{ dataBase64: 'data:image/png;base64,'+PNG1.toString('base64') });
  assert(up1.status===201, 'upload 201 got '+up1.status+' '+JSON.stringify(up1.data));
  assert(up1.data?.media?.sha256 && up1.data?.url?.startsWith('/api/media/file/'), 'upload payload');
  const sha = up1.data.media.sha256;
  const mediaId = up1.data.media.id;
  const casFile = path.join(mediaDir, up1.data.media.rel_path);
  assert(fs.existsSync(casFile), 'CAS file exists: '+casFile);
  console.log('1 upload+CAS: OK');

  const up2 = await j('POST','/api/media/images',{ dataBase64: PNG1.toString('base64') });
  assert(up2.status===200 && up2.data?.deduped===true, 'dedup 200 got '+up2.status+' '+JSON.stringify(up2.data));
  assert(up2.data.media.sha256===sha && up2.data.media.id===mediaId, 'dedup same record');
  console.log('2 dedup SHA-256: OK');

  const bad = await j('POST','/api/media/images',{ dataBase64: Buffer.from('not an image at all').toString('base64') });
  assert(bad.status===400, 'invalid rejected got '+bad.status);
  console.log('3 magic-byte validation: OK');

  const sf = await fetch(base + up1.data.url);
  assert(sf.status===200, 'serve 200');
  assert((sf.headers.get('content-type')||'').includes('image/png'), 'serve content-type');
  const buf = Buffer.from(await sf.arrayBuffer());
  assert(buf.length===PNG1.length, 'serve bytes');
  console.log('4 serve: OK');

  const cn = await j('POST','/api/notes',{ title: 'Cover Target D ' + Date.now(), body: 'x' });
  assert(cn.status===201, 'create note '+cn.status+' '+JSON.stringify(cn.data));
  const note = cn.data.note;
  const cv = await j('POST', `/api/notes/${note.id}/cover`, { expectedVersion: note.version, coverMediaId: mediaId });
  assert(cv.status===200 && cv.data?.note?.cover_media_id===mediaId, 'cover set '+cv.status+' '+JSON.stringify(cv.data));
  const v2 = cv.data.note.version;
  const stale = await j('POST', `/api/notes/${note.id}/cover`, { expectedVersion: note.version, coverMediaId: null });
  assert(stale.status===409, 'stale cover conflict got '+stale.status);
  const clr = await j('POST', `/api/notes/${note.id}/cover`, { expectedVersion: v2, coverMediaId: null });
  assert(clr.status===200 && clr.data?.note?.cover_media_id==null, 'cover clear '+JSON.stringify(clr.data));
  console.log('5 cover refs + optimistic concurrency: OK');

  srv.kill('SIGTERM'); await sleep(500);
  const db = new DatabaseSync(dbPath);
  const jid = crypto.randomUUID(); const mid = crypto.randomUUID();
  const stage = path.join(mediaDir, 'staging', jid + '.png');
  fs.writeFileSync(stage, PNG1);
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO media_journal (id,op,state,media_id,sha256,stage_path,target_rel_path,note_id,details,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run(jid,'import','staged',mid,sha,stage,'cas/or/phan.png',null,'',now,now);
  db.close();
  const { recoverMedia } = await imp(path.join(root, 'server/src/services/mediaService.ts'));
  const dbc = new DatabaseSync(dbPath);
  const rec = await recoverMedia(dbc, mediaDir);
  dbc.close();
  assert(rec.quarantined >= 1 || rec.recovered >= 1, 'recovery acted '+JSON.stringify(rec));
  assert(!fs.existsSync(stage), 'staged file removed/quarantined');
  console.log('6 crash recovery (staged journal): OK', rec);

  console.log('\nPACKAGE D MEDIA TEST: PASS');
} catch (e) {
  console.error('\nFAIL:', e?.stack || e);
  console.error('server out:\n', out.slice(-5000));
  process.exitCode = 1;
} finally {
  try { srv.kill('SIGTERM'); } catch {}
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}
