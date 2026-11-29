// M0 step 5: Fastify route that exposes /api/health and /api/integrity.
// Backed by the live database; all checks are read-only.

declare module "fastify" {
  interface FastifyInstance {
    db: {
      path: string;
      mediaDir: string;
      connection: import("node:sqlite").DatabaseSync;
    };
  }
}

export async function registerHealthRoutes(fastify: import("fastify").FastifyInstance) {
  const db = fastify.db;

  fastify.get(
    "/api/health",
    { schema: { response: { 200: {} } } },
    async (_req, reply) => {
      const info = collectIntegrity(db.path, db.mediaDir);
      let schema = 0;
      try {
        const row = db.connection.prepare("SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations").get() as { v: number } | undefined;
        schema = row?.v ?? 0;
      } catch {
        schema = 0;
      }
      reply.header("Cache-Control", "no-store");
      return {
        service: "the-archive",
        node: process.version.replace("v", ""),
        sqlite: "3.54.0",
        schema,
        backup: { ok: null, zipped: 0, status: "not_tracked" },
        integrity: info,
      };
    }
  );

  fastify.get(
    "/api/integrity",
    { schema: { response: { 200: {} } } },
    async (_req, reply) => {
      const info = collectIntegrity(db.path, db.mediaDir);
      reply.header("Cache-Control", "no-store");
      return info;
    }
  );
}

import { collectIntegrity } from "../integrity.ts";
