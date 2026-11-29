// Migration runner entry point. Applies the initial schema and any pending
// versioned migrations, records each in schema_migrations, and ensures a fresh
// database reaches a valid initialized state (archive_id in settings).
// CommonJS so require("node:sqlite") loads fine.
// Respects ARCHIVE_DB_PATH (absolute or cwd-relative) for explicit/isolated DBs;
// defaults to <project>/data/archive.db.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const root = path.resolve(__dirname, "..");
const dbPath = process.env.ARCHIVE_DB_PATH ? path.resolve(process.env.ARCHIVE_DB_PATH) : path.join(root, "data", "archive.db");
const migrationsDir = path.join(root, "server", "src", "db", "migrations");

fs.mkdirSync(path.dirname(dbPath), { recursive: true });
if (!fs.existsSync(dbPath)) fs.writeFileSync(dbPath, "");

const db = new DatabaseSync(dbPath);
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");
db.exec("PRAGMA busy_timeout = 5000;");

function hasTable(name) {
  const row = db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name=?").get(name);
  return row.n > 0;
}

function currentVersion() {
  if (!hasTable("schema_migrations")) return 0;
  const row = db.prepare("SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations").get();
  return row.v;
}

function isApplied(version) {
  if (!hasTable("schema_migrations")) return false;
  return !!db.prepare("SELECT 1 AS x FROM schema_migrations WHERE version=?").get(version);
}

function readMigrations(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile() && /^\d+_.*\.sql$/.test(d.name))
    .map((d) => d.name)
    .sort()
    .map((name) => {
      const m = /^(\d+)_(.+)\.sql$/.exec(name);
      return { version: Number(m[1]), name };
    });
}

const migrations = readMigrations(migrationsDir);
let applied = 0;

for (const m of migrations) {
  const sql = fs.readFileSync(path.join(migrationsDir, m.name), "utf8");
  const v = currentVersion();

  if (m.version === 1) {
    // Initial schema: apply if not fully initialized; record ledger row if missing.
    if (!hasTable("schema_migrations")) {
      db.exec(sql);
      if (!hasTable("schema_migrations")) throw new Error("schema_migrations table missing after applying 001_init.sql");
    }
    if (currentVersion() < 1) {
      // If schema tables exist but ledger row missing (e.g., prior partial init), do not re-exec.
      if (!hasTable("settings")) db.exec(sql);
      const exists = db.prepare("SELECT 1 AS x FROM schema_migrations WHERE version=?").get(m.version);
      if (!exists) {
        db.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)")
          .run(m.version, m.name, new Date().toISOString());
      }
      applied += 1;
      console.log(`Applied/recorded initial schema ${m.name} (v${m.version})`);
    }
    continue;
  }

  if (!isApplied(m.version)) {
    db.exec(sql);
    db.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)")
      .run(m.version, m.name, new Date().toISOString());
    applied += 1;
    console.log(`Applied migration ${m.name} (v${m.version})`);
  }
}

// Ensure a valid initialized state for integrity checks.
const archiveId = db.prepare("SELECT value FROM settings WHERE key='archive_id'").get();
if (!archiveId) {
  const id = crypto.randomUUID();
  db.prepare("INSERT INTO settings (key, value) VALUES ('archive_id', ?)").run(id);
  console.log(`Initialized archive_id=${id}`);
}

// M3/004 + M5-B: idempotent, staged, pre-commit-validated FTS5 rebuild from
// source-of-truth live notes using the SAME approved normalization as indexing
// and queries (query==index parity). Never drops notes_fts; on validation
// failure rolls back and preserves the previous index. Safe to rerun.
function hasTableForBackfill(name) {
  const row = db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name=?").get(name);
  return row.n > 0;
}
if (hasTableForBackfill("notes_fts")) {
  const { rebuildSearchIndex } = require(path.join(root, "server", "src", "repositories", "searchRepo.ts"));
  const r = rebuildSearchIndex(db);
  if (!r || !r.ok) {
    throw new Error(`notes_fts rebuild failed (${r && r.phase}): ${r && r.error}`);
  }
  console.log(`Rebuilt notes_fts from ${r.sourceCount} live note(s) (normalized, staged, pre-commit validated)`);
}

const schemaVersion = currentVersion();
db.close();
console.log(`Migrate applied ${applied} migration(s); schema_version=${schemaVersion}`);
