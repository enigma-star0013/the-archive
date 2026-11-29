import type { FastifyInstance } from "fastify";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { ApiError } from "../lib/http.ts";
import * as svc from "../services/mediaService.ts";

const importSchema = z.object({
  dataBase64: z.string().min(1),
  filename: z.string().max(255).optional(),
  noteId: z.string().optional().nullable(),
});

function sendError(reply: any, err: unknown) {
  if (err instanceof ApiError) return reply.code(err.status).send({ error: { code: err.code, message: err.message } });
  const message = err instanceof Error ? err.message : "Internal error";
  return reply.code(500).send({ error: { code: "internal_error", message } });
}

export async function registerMediaRoutes(fastify: FastifyInstance) {
  const db = () => fastify.db.connection;
  const mediaDir = () => fastify.db.mediaDir;

  // Dependency-free upload path (JSON/base64) to respect "no unapproved deps".
  fastify.post("/api/media/images", async (req, reply) => {
    try {
      const parsed = importSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: { code: "validation_error", message: parsed.error.issues.map(i => i.message).join("; ") } });
      const out = await svc.importNoteImage(db(), mediaDir(), parsed.data);
      return reply.code(out.deduped ? 200 : 201).send({ media: out.media, deduped: out.deduped, url: `/api/media/file/${out.media.id}` });
    } catch (e) { return sendError(reply, e); }
  });

  fastify.get("/api/media/:id", async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const row = svc.getMedia(db(), id);
      return { media: row, url: `/api/media/file/${row.id}` };
    } catch (e) { return sendError(reply, e); }
  });

  fastify.get("/api/media/file/:id", async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const row = svc.getMedia(db(), id);
      const fp = svc.resolveFile(mediaDir(), row);
      if (!fs.existsSync(fp)) return reply.code(404).send({ error: { code: "media_missing", message: "Media file missing." } });
      reply.header("Content-Type", row.mime);
      reply.header("Cache-Control", "private, max-age=31536000, immutable");
      reply.header("X-Content-Type-Options", "nosniff");
      return reply.send(fs.createReadStream(fp));
    } catch (e) { return sendError(reply, e); }
  });

  fastify.post("/api/notes/:id/cover", async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const body = req.body as any;
      const coverMediaId = body?.coverMediaId === null ? null : (typeof body?.coverMediaId === "string" ? body.coverMediaId : undefined);
      const expectedVersion = Number(body?.expectedVersion ?? body?.version);
      if (!Number.isInteger(expectedVersion) || expectedVersion <= 0) return reply.code(428).send({ error: { code: "version_required", message: "expectedVersion is required." } });
      if (coverMediaId === undefined) return reply.code(400).send({ error: { code: "validation_error", message: "coverMediaId (string or null) is required." } });
      const out = svc.setNoteCover(db(), id, expectedVersion, coverMediaId);
      // return full note payload via notes service shape not imported; caller can refetch
      return { ok: true, note: out.note };
    } catch (e) { return sendError(reply, e); }
  });
}
