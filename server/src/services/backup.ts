// M0: media-aware backup and restore with proper ZIP format, hash verification,
// and safe failure handling.
//
// Backup model:
//   * Acquire backup.lock (serialises backup/media mutation).
//   * VACUUM INTO a temp snapshot (outside explicit transaction).
//   * Build a ZIP containing: archive.db, manifest.json, media/* files.
//   * Verify every media SHA-256/size referenced by the snapshot manifest
//     (from the source media) before declaring success.
// Restore model:
//   * Unpack ZIP into a scratch directory.
//   * Verify manifest, DB presence, and every media file's SHA-256/size.
//   * Copy verified DB + media into outDir only after all checks pass.
//   * On failure, leave outDir untouched as much as possible (write to
//     outDir/.restore-scratch then move into place).

import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { unzipSync, zipSync } from "fflate";

export interface BackupResult {
  backup: string;
  db: { path: string; rows: number; bytes: number };
  media: { copied: number; verified: number; bytes: number };
  copied?: number;
  verifiedCount?: number;
  bytes?: number;
  verified: boolean;
  error: string | null;
}

interface ManifestEntry {
  rel_path: string;
  sha256: string;
  bytes: number;
}

interface Manifest {
  version: 1;
  created_at: string;
  db: { file: string; bytes: number; sha256: string };
  media: ManifestEntry[];
}

function lockFile(dbPath: string): string {
  return path.resolve(dbPath, "..", "backup.lock");
}

function sha256(buf: Uint8Array | Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

async function acquireLock(dbPath: string, timeoutMs = 5000): Promise<void> {
  const lockPath = lockFile(dbPath);
  const start = Date.now();
  while (true) {
    try {
      const fd = fs.openSync(lockPath, "wx");
      fs.closeSync(fd);
      return;
    } catch (e: any) {
      if (e && e.code !== "EEXIST") throw e;
      if (Date.now() - start > timeoutMs) {
        throw new Error("Backup: could not acquire lock within the timeout.");
      }
      await new Promise((r) => setTimeout(r, 50));
    }
  }
}

function releaseLock(dbPath: string): void {
  try { fs.unlinkSync(lockFile(dbPath)); } catch { /* best effort */ }
}

function readFileBuf(p: string): Uint8Array {
  return fs.readFileSync(p);
}

export async function backup(dbPath: string, mediaDir: string, outZip: string): Promise<BackupResult> {
  const resolvedDb = path.resolve(dbPath);
  const resolvedMedia = path.resolve(mediaDir);
  const resolvedOut = path.resolve(outZip);
  await fsp.mkdir(path.dirname(resolvedOut), { recursive: true });
  await acquireLock(resolvedDb);
  const tmpDb = path.resolve(path.dirname(resolvedOut), `archive-backup-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
  try {
    const dbConn = new DatabaseSync(resolvedDb);
    try {
      dbConn.exec("PRAGMA journal_mode = WAL;");
      dbConn.exec("PRAGMA synchronous = NORMAL;");
      dbConn.exec("PRAGMA foreign_keys = ON;");
      dbConn.exec("PRAGMA busy_timeout = 5000;");
      dbConn.exec(`VACUUM INTO '${tmpDb.replace(/'/g, "''")}'`);

      const rows = dbConn.prepare("SELECT sha256, bytes, rel_path FROM media ORDER BY id").all() as unknown as ManifestEntry[];
      const dbBuf = readFileBuf(tmpDb);
      const files: Record<string, Uint8Array> = {};
      files["archive.db"] = dbBuf;

      let copied = 0;
      let copiedBytes = 0;
      const mediaEntries: ManifestEntry[] = [];

      for (const row of rows) {
        const src = path.resolve(resolvedMedia, row.rel_path);
        if (!fs.existsSync(src)) {
          throw new Error(`Backup: media missing for sha256 ${row.sha256} (${row.rel_path})`);
        }
        const data = readFileBuf(src);
        if (data.length !== row.bytes) {
          throw new Error(`Backup: size mismatch for ${row.rel_path} (expected ${row.bytes}, got ${data.length})`);
        }
        const h = sha256(data);
        if (h !== row.sha256) {
          throw new Error(`Backup: hash mismatch for ${row.rel_path}`);
        }
        const zipPath = "media/" + row.rel_path.replace(/\\/g, "/");
        files[zipPath] = data;
        mediaEntries.push({ rel_path: row.rel_path, sha256: row.sha256, bytes: row.bytes });
        copied += 1;
        copiedBytes += row.bytes;
      }

      const manifest: Manifest = {
        version: 1,
        created_at: new Date().toISOString(),
        db: { file: "archive.db", bytes: dbBuf.length, sha256: sha256(dbBuf) },
        media: mediaEntries,
      };
      files["manifest.json"] = new TextEncoder().encode(JSON.stringify(manifest, null, 2));

      const zipped = zipSync(files, { level: 6 });
      fs.writeFileSync(resolvedOut, zipped);

      return {
        backup: resolvedOut,
        db: { path: resolvedDb, rows: rows.length, bytes: dbBuf.length },
        media: { copied, verified: rows.length, bytes: copiedBytes },
        verified: true,
        error: null,
      };
    } finally {
      dbConn.close();
    }
  } catch (err: any) {
    return {
      backup: resolvedOut,
      db: { path: resolvedDb, rows: 0, bytes: 0 },
      media: { copied: 0, verified: 0, bytes: 0 },
      verified: false,
      error: err && err.message ? err.message : String(err),
    };
  } finally {
    releaseLock(resolvedDb);
    try { fs.unlinkSync(tmpDb); } catch { /* ignore */ }
  }
}

function safeJoin(base: string, rel: string): string {
  const target = path.resolve(base, rel);
  const baseResolved = path.resolve(base);
  if (target !== baseResolved && !target.startsWith(baseResolved + path.sep)) {
    throw new Error(`Restore: unsafe path in archive: ${rel}`);
  }
  return target;
}

export async function restore(zipPath: string, outDir: string): Promise<BackupResult> {
  const resolvedZip = path.resolve(zipPath);
  const resolvedOut = path.resolve(outDir);
  const scratch = path.resolve(resolvedOut, `.restore-scratch-${Date.now()}`);
  try {
    if (!fs.existsSync(resolvedZip)) throw new Error(`Restore: zip not found: ${resolvedZip}`);
    const zipData = fs.readFileSync(resolvedZip);
    const unzipped = unzipSync(zipData);

    const manifestBytes = unzipped["manifest.json"];
    const dbBytes = unzipped["archive.db"];
    if (!manifestBytes || !dbBytes) {
      throw new Error("Restore: archive missing manifest.json or archive.db");
    }
    const manifest = JSON.parse(new TextDecoder().decode(manifestBytes)) as Manifest;
    if (!manifest || manifest.version !== 1 || !Array.isArray(manifest.media)) {
      throw new Error("Restore: invalid manifest");
    }

    await fsp.mkdir(scratch, { recursive: true });
    const scratchMedia = path.join(scratch, "media");
    await fsp.mkdir(scratchMedia, { recursive: true });

    if (dbBytes.length !== manifest.db.bytes) {
      throw new Error(`Restore: DB size mismatch (expected ${manifest.db.bytes}, got ${dbBytes.length})`);
    }
    const dbHash = sha256(dbBytes);
    if (dbHash !== manifest.db.sha256) {
      throw new Error("Restore: DB hash mismatch");
    }

    let verified = 0;
    let mediaBytes = 0;
    for (const entry of manifest.media) {
      const zipKey = "media/" + entry.rel_path.replace(/\\/g, "/");
      const data = unzipped[zipKey];
      if (!data) throw new Error(`Restore: missing media entry ${entry.rel_path}`);
      if (data.length !== entry.bytes) {
        throw new Error(`Restore: size mismatch for ${entry.rel_path}`);
      }
      const h = sha256(data);
      if (h !== entry.sha256) {
        throw new Error(`Restore: hash mismatch for ${entry.rel_path}`);
      }
      const dest = safeJoin(scratchMedia, entry.rel_path);
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, data);
      verified += 1;
      mediaBytes += data.length;
    }

    await fsp.mkdir(resolvedOut, { recursive: true });
    const outDb = path.join(resolvedOut, "archive.db");
    fs.writeFileSync(outDb, dbBytes);

    const outMedia = path.join(resolvedOut, "media");
    await fsp.mkdir(outMedia, { recursive: true });
    for (const entry of manifest.media) {
      const src = safeJoin(scratchMedia, entry.rel_path);
      const dest = safeJoin(outMedia, entry.rel_path);
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      fs.copyFileSync(src, dest);
    }

    const check = new DatabaseSync(outDb);
    try {
      check.exec("PRAGMA foreign_keys = ON;");
      const t = check.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table'").get() as { n: number };
      if (t.n < 1) throw new Error("Restore: restored DB has no tables");
    } finally {
      check.close();
    }

    return {
      backup: resolvedZip,
      db: { path: outDb, rows: manifest.media.length, bytes: dbBytes.length },
      media: { copied: verified, verified, bytes: mediaBytes },
      verified: true,
      error: null,
    };
  } catch (err: any) {
    return {
      backup: resolvedZip,
      db: { path: resolvedOut, rows: 0, bytes: 0 },
      media: { copied: 0, verified: 0, bytes: 0 },
      verified: false,
      error: err && err.message ? err.message : String(err),
    };
  } finally {
    try { fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}
