// M0 step 2: migration runner. Applies the final initial schema plus any
// pending migrations in one pass, recording each applied migration in
// schema_migrations.

import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface MigrationMeta {
  version: number;
  name: string;
  applied_at: string;
}

export function readMigrations(dir: string): MigrationMeta[] {
  const files = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile() && /^\d+_.*\.sql$/.test(d.name))
    .map((d) => d.name)
    .sort();
  const metas: MigrationMeta[] = [];
  for (const f of files) {
    const m = /^(\d+)_(.+)\.sql$/.exec(f);
    if (m === null) continue;
    const name = m[0];
    metas.push({ version: Number(m[1]), name, applied_at: "" });
  }
  return metas;
}

export function getCurrentVersion(db: DatabaseSync): number {
  const row = db.prepare("SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations").get() as { v: number };
  return row.v;
}

export function hasSchemaTable(db: DatabaseSync): boolean {
  const row = db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='schema_migrations'").get() as { n: number };
  return row.n > 0;
}

export function migrate(db: DatabaseSync, migrationsDir: string): MigrationMeta[] {
  const migrations = readMigrations(migrationsDir);
  const applied: MigrationMeta[] = [];

  for (const m of migrations) {
    const name = m.name as string;
    const sql = fs.readFileSync(path.join(migrationsDir, name), "utf8");

    if (m.version === 1 && migrations.length === 1) {
      // Initial schema file: apply it only if the ledger table does not exist.
      if (!hasSchemaTable(db)) {
        db.exec(sql);
        applied.push({ version: 0, name, applied_at: new Date().toISOString() });
      }
      continue;
    }
    if (m.version > getCurrentVersion(db)) {
      db.exec(sql);
      db.prepare(
        "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)"
      ).run(m.version, m.name, new Date().toISOString());
      applied.push({ version: m.version, name, applied_at: new Date().toISOString() });
    }
  }
  return applied;
}
