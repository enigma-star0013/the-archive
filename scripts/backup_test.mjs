import { backup } from "../server/src/services/backup.ts";

const r = await backup("data/archive.db", "data/media", "backup-artifacts/test-archive.zip");
console.log("backup verified:", r.verified);
console.log("error:", r.error);
console.log("db.rows:", r.db.rows, "db.bytes:", r.db.bytes);
console.log("media.copied:", r.media.copied, "media.bytes:", r.media.bytes);
console.log("media.verified:", r.media.verified);
console.log("outZip:", r.backup);
