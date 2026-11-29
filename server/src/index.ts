// Fastify server entry point. Exposes the SQLite-backed API on 127.0.0.1.

import Fastify from "fastify";
import { registerMediaRoutes } from "./routes/media.ts";
import { recoverMedia } from "./services/mediaService.ts";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { registerHealthRoutes } from "./services/routes/health.ts";
import { registerNotesRoutes } from "./routes/notes.ts";
import { registerSearchRoutes } from "./routes/search.ts";
import { registerTagsRoutes } from "./routes/tags.ts";
import { registerCollectionsRoutes } from "./routes/collections.ts";
import { registerConnectionsRoutes } from "./routes/connections.ts";
import { registerGraphRoutes } from "./routes/graph.ts";

const root = path.resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const dbPath = process.env.ARCHIVE_DB_PATH ? path.resolve(process.env.ARCHIVE_DB_PATH) : path.join(root, "data", "archive.db");
const mediaDir = process.env.ARCHIVE_MEDIA_DIR ? path.resolve(process.env.ARCHIVE_MEDIA_DIR) : path.join(root, "data", "media");

const db = new DatabaseSync(dbPath);
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");
db.exec("PRAGMA synchronous = NORMAL;");
db.exec("PRAGMA busy_timeout = 5000;");

const fastify = Fastify({
  logger: false,
  bodyLimit: 15 * 1024 * 1024, // Package D: allow base64 image payloads (validated server-side)
});

fastify.decorate("db", {
  path: dbPath,
  mediaDir,
  get connection(): DatabaseSync {
    return db;
  },
});

registerHealthRoutes(fastify);
registerNotesRoutes(fastify);
registerSearchRoutes(fastify);
registerTagsRoutes(fastify);
registerMediaRoutes(fastify);
registerCollectionsRoutes(fastify);
registerConnectionsRoutes(fastify);
registerGraphRoutes(fastify);

// Package D: crash-safe media recovery at startup (staging/journal/quarantine).
recoverMedia(db, mediaDir).then(r => { if (r.recovered || r.quarantined || r.errors.length) console.log("media recovery", r); }).catch(e => console.error("media recovery failed", e));

// Backup endpoints (M0)
fastify.post("/api/backup", async (req, reply) => {
  try {
    const out = path.join(process.env.BACKUP_OUT ?? "backup-artifacts", `archive-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.zip`);
    const mod = await import("./services/backup.ts");
    const r = await mod.backup(dbPath, mediaDir, out);
    if (!r.verified) {
      reply.code(500).send({ error: r.error });
      return;
    }
    reply.code(200).send({ backup: r.backup, db: r.db, media: r.media });
  } catch (e: any) {
    reply.code(500).send({ error: e?.message ?? String(e) });
  }
});

const port = Number(process.env.PORT ?? 3000);
fastify.listen({ port, host: "127.0.0.1" }, (err, addr) => {
  if (err) {
    console.error(err);
    process.exit(1);
  }
  console.log("THE ARCHIVE API listening on", addr);
});
