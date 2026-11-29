// M0 step 4: media-aware backup CLI.
// Usage: npm run backup
import path from "node:path";
import { fileURLToPath } from "node:url";
import { backup } from "../server/src/services/backup.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const dbPath = process.argv[2] ?? path.join(root, "data", "archive.db");
const mediaDir = process.argv[3] ?? path.join(root, "data", "media");
const out = process.argv[4] ?? path.resolve(process.cwd(), "backup-artifacts", `archive-${new Date().toISOString().slice(0, 19)}.zip`);

const r = await backup(dbPath, mediaDir, out);
console.log("backup:", r.verified ? "OK" : "FAILED");
if (r.error) console.error("  error:", r.error);
