// M0 step 3: holds the SQLite writer connection and exposes a typed query
// surface for the whole server. One instance per process; no pooling.

import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

let db: DatabaseSync | null = null;

export function getDb(dbPath: string): DatabaseSync {
  if (!db) {
    if (!fs.existsSync(dbPath)) fs.writeFileSync(dbPath, "");
    db = new DatabaseSync(dbPath);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec("PRAGMA busy_timeout = 5000;");
    db.exec("PRAGMA wal_autocheckpoint = 1;");
  }
  return db;
}

export function withDb<T>(dbPath: string, fn: (db: DatabaseSync) => T): T {
  const d = getDb(dbPath);
  try {
    return fn(d);
  } finally {
    // nothing to close: single-writer process-local connection
  }
}
