import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { parseIfMatch } from "../lib/notes.ts";
import * as svc from "../services/notesService.ts";
import { ApiError } from "../lib/http.ts";

const createSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(500),
  body: z.string().optional().default(""),
  language: z.string().trim().min(2).max(16).nullable().optional(),
});

const updateSchema = z.object({
  title: z.string().trim().min(1).max(500).optional(),
  body: z.string().optional(),
  language: z.string().trim().min(2).max(16).nullable().optional(),
  archived: z.boolean().optional(),
  pinned: z.boolean().optional(),
  expectedVersion: z.number().int().positive().optional(),
  version: z.number().int().positive().optional(),
}).refine((v) => v.title !== undefined || v.body !== undefined || v.language !== undefined || v.archived !== undefined || v.pinned !== undefined, {
  message: "At least one field must be provided for update.",
});

function sendError(reply: any, err: unknown) {
  if (err instanceof ApiError) {
    return reply.code(err.status).send({ error: { code: err.code, message: err.message } });
  }
  const message = err instanceof Error ? err.message : "Internal error";
  return reply.code(500).send({ error: { code: "internal_error", message } });
}

export async function registerNotesRoutes(fastify: FastifyInstance) {
  const db = () => fastify.db.connection;

  fastify.get("/api/notes", async (_req, reply) => {
    try { return svc.listNotes(db()); } catch (e) { return sendError(reply, e); }
  });

  fastify.post("/api/notes", async (req, reply) => {
    try {
      const parsed = createSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: { code: "validation_error", message: parsed.error.issues.map(i => i.message).join("; ") } });
      const out = svc.createNote(db(), parsed.data);
      return reply.code(201).send(out);
    } catch (e) { return sendError(reply, e); }
  });

  fastify.get("/api/notes/:id", async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      return svc.getNote(db(), id);
    } catch (e) { return sendError(reply, e); }
  });

  fastify.patch("/api/notes/:id", async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const parsed = updateSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: { code: "validation_error", message: parsed.error.issues.map(i => i.message).join("; ") } });
      const fromHeader = parseIfMatch(req.headers["if-match"] as string | undefined);
      const expected = fromHeader ?? parsed.data.expectedVersion ?? parsed.data.version ?? null;
      if (expected === null) {
        return reply.code(428).send({ error: { code: "version_required", message: "Provide If-Match header or expectedVersion/version for conflict protection." } });
      }
      const out = svc.updateNote(db(), id, expected, parsed.data);
      return out;
    } catch (e) { return sendError(reply, e); }
  });

  fastify.delete("/api/notes/:id", async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const out = svc.trashNote(db(), id);
      return reply.code(200).send(out);
    } catch (e) { return sendError(reply, e); }
  });

  fastify.get("/api/trash", async (_req, reply) => {
    try { return svc.listTrash(db()); } catch (e) { return sendError(reply, e); }
  });

  fastify.post("/api/trash/:id/restore", async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      return svc.restoreNote(db(), id);
    } catch (e) { return sendError(reply, e); }
  });

  fastify.delete("/api/trash/:id", async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const out = svc.permanentlyDeleteTrashed(db(), id);
      return reply.code(200).send(out);
    } catch (e) { return sendError(reply, e); }
  });
}
