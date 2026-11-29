// M0: backup + restore verification (DB and media hashes).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { backup, restore } from "../server/src/services/backup.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

function sha256File(p) {
  return crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
}

async function main() {
  const dbPath = path.join(root, "data", "archive.db");
  const mediaDir = path.join(root, "data", "media");
  const zipPath = path.join(root, "backup-artifacts", "m0-verify.zip");
  const restoreDir = path.join(root, "backup-artifacts", "restore-target");

  fs.rmSync(restoreDir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(zipPath), { recursive: true });

  console.log("== BACKUP ==");
  const b = await backup(dbPath, mediaDir, zipPath);
  console.log("verified:", b.verified);
  console.log("error:", b.error);
  console.log("db:", b.db);
  console.log("media:", b.media);
  if (!b.verified) process.exit(1);

  console.log("\n== RESTORE ==");
  const r = await restore(zipPath, restoreDir);
  console.log("verified:", r.verified);
  console.log("error:", r.error);
  console.log("db:", r.db);
  console.log("media:", r.media);
  if (!r.verified) process.exit(1);

  console.log("\n== HASH VERIFICATION ==");
  // Compare restored DB bytes/hash to the DB snapshot in the zip (manifest) by re-reading zip? 
  // Easier: compare restored files to originals where applicable, and verify restore reported verified.
  // The restore function already verifies all hashes against manifest; we also cross-check restored files exist and match expected sizes/hashes from original media rows.
  const { DatabaseSync } = await import("node:sqlite");
  const srcDb = new DatabaseSync(dbPath);
  const rows = srcDb.prepare("SELECT sha256, bytes, rel_path FROM media ORDER BY id").all();
  srcDb.close();
  let ok = true;
  for (const row of rows) {
    const restored = path.join(restoreDir, "media", row.rel_path);
    if (!fs.existsSync(restored)) { console.error("MISSING restored media:", row.rel_path); ok = false; continue; }
    const st = fs.statSync(restored);
    const h = sha256File(restored);
    const pass = st.size === row.bytes && h === row.sha256;
    console.log(`media ${row.rel_path}: size ${st.size}==${row.bytes} hash ${h===row.sha256?'OK':'MISMATCH'} => ${pass?'PASS':'FAIL'}`);
    if (!pass) ok = false;
  }
  // Restored DB should be openable and have tables.
  const rdb = new DatabaseSync(path.join(restoreDir, "archive.db"));
  const t = rdb.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table'").get();
  const jm = rdb.prepare("PRAGMA journal_mode").get();
  console.log(`restored db tables=${t.n} journal_mode=${jm.journal_mode}`);
  rdb.close();
  if (t.n < 1) { console.error("FAIL: restored DB empty"); ok = false; }
  console.log("\nBACKUP_RESTORE_HASH_VERIFY:", ok ? "PASS" : "FAIL");
  if (!ok) process.exit(1);
}

main().catch(e => { console.error(e); process.exit(1); });
