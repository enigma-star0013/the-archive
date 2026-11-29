// M0 verification: migration on a fresh DB and on an already-initialized DB.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const tmp = path.join(root, 'data', '_migrate_test_tmp');
const tmpDb = path.join(tmp, 'archive.db');
const tmpMig = path.join(tmp, 'migrations');
fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(tmp, { recursive: true });
// Copy migrations
fs.mkdirSync(tmpMig, { recursive: true });
const srcMig = path.join(root, 'server', 'src', 'db', 'migrations');
for (const f of fs.readdirSync(srcMig)) fs.copyFileSync(path.join(srcMig,f), path.join(tmpMig,f));

// Write a temp runner that uses tmp paths (mirrors migrate.cjs logic)
const runner = path.join(tmp, 'run_migrate.cjs');
fs.writeFileSync(runner, `
const fs = require('node:fs'); const path = require('node:path'); const crypto = require('node:crypto'); const {DatabaseSync}=require('node:sqlite');
const dbPath=${JSON.stringify(tmpDb)}; const migrationsDir=${JSON.stringify(tmpMig)};
fs.mkdirSync(path.dirname(dbPath),{recursive:true}); if(!fs.existsSync(dbPath)) fs.writeFileSync(dbPath,'');
const db=new DatabaseSync(dbPath);
db.exec("PRAGMA journal_mode = WAL;"); db.exec("PRAGMA foreign_keys = ON;"); db.exec("PRAGMA busy_timeout = 5000;");
function hasTable(n){return db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name=?").get(n).n>0;}
function currentVersion(){ if(!hasTable('schema_migrations')) return 0; return db.prepare("SELECT COALESCE(MAX(version),0) AS v FROM schema_migrations").get().v; }
const migrations=fs.readdirSync(migrationsDir).filter(f=>/^\d+_.*\.sql$/.test(f)).sort().map(name=>({version:Number(name.match(/^(\d+)/)[1]),name}));
let applied=0;
for(const m of migrations){ const sql=fs.readFileSync(path.join(migrationsDir,m.name),'utf8'); const v=currentVersion();
  if(m.version===1){ if(!hasTable('schema_migrations')||v<1){ db.exec(sql); if(!db.prepare("SELECT 1 FROM schema_migrations WHERE version=?").get(m.version)) db.prepare("INSERT INTO schema_migrations (version,name,applied_at) VALUES (?,?,?)").run(m.version,m.name,new Date().toISOString()); applied++; } continue; }
  if(m.version>v){ db.exec(sql); db.prepare("INSERT INTO schema_migrations (version,name,applied_at) VALUES (?,?,?)").run(m.version,m.name,new Date().toISOString()); applied++; }
}
if(!db.prepare("SELECT value FROM settings WHERE key='archive_id'").get()) db.prepare("INSERT INTO settings (key,value) VALUES ('archive_id',?)").run(crypto.randomUUID());
db.close(); console.log('applied='+applied);
`);

function check(label) {
  const {DatabaseSync}=require('node:sqlite');
  const d=new DatabaseSync(tmpDb);
  const jm=d.prepare('PRAGMA journal_mode').get().journal_mode;
  const fk=d.prepare('PRAGMA foreign_keys').get().foreign_keys;
  const ver=d.prepare('SELECT COALESCE(MAX(version),0) AS v FROM schema_migrations').get().v;
  const sm=d.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get().n;
  const aid=d.prepare("SELECT value FROM settings WHERE key='archive_id'").get();
  const tables=d.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").get().n;
  d.close();
  const ok = jm==='wal' && fk===1 && ver===1 && sm===1 && !!aid && tables>=16;
  console.log(label, {journal_mode:jm, foreign_keys:fk, schema_version:ver, schema_migrations_rows:sm, archive_id:!!aid, tables, ok});
  if(!ok) process.exitCode=1;
}

console.log('== FRESH DB MIGRATION ==');
console.log(execFileSync(process.execPath, [runner], {encoding:'utf8'}).trim());
check('fresh_state');

console.log('\n== ALREADY INITIALIZED (RE-RUN) ==');
console.log(execFileSync(process.execPath, [runner], {encoding:'utf8'}).trim());
check('rerun_state');

fs.rmSync(tmp, {recursive:true, force:true});
console.log('\nMIGRATION_FRESH_AND_RERUN: ' + (process.exitCode ? 'FAIL' : 'PASS'));
