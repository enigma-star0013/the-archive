// M0 restore CLI: node scripts/restore.mjs <zipPath> <outDir>
import path from "node:path";
import { fileURLToPath } from "node:url";
import { restore } from "../server/src/services/backup.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const [zipPath, outDir] = process.argv.slice(2);
if (!zipPath || !outDir) {
  console.error("Usage: node scripts/restore.mjs <zipPath> <outDir>");
  process.exit(2);
}
const r = await restore(path.resolve(root, zipPath), path.resolve(root, outDir));
console.log("restore verified:", r.verified);
console.log("error:", r.error);
console.log("db:", r.db);
console.log("media:", r.media);
if (!r.verified) process.exit(1);
