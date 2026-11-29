import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ApiError } from "../lib/http.ts";
import * as svc from "../services/collectionsService.ts";

const createSchema = z.object({
  title: z.string(),
  kind: z.string().optional().default("note_set"),
  description: z.string().nullable().optional(),
  color: z.string().nullable().optional(),
  icon: z.string().nullable().optional(),
  pinned: z.boolean().optional(),
});

const updateSchema = z.object({
  title: z.string().optional(),
  kind: z.string().optional(),
  description: z.string().nullable().optional(),
  color: z.string().nullable().optional(),
  icon: z.string().nullable().optional(),
  pinned: z.boolean().optional(),
}).refine((v) => v.title !== undefined || v.kind !== undefined || v.description !== undefined || v.color !== undefined || v.icon !== undefined || v.pinned !== undefined, { message: "At least one field must be provided." });

const addItemSchema = z.object({ noteId: z.string().min(1) });
const itemsSchema = z.object({ noteIds: z.array(z.string()) });

function sendError(reply: any, err: unknown) {
  if (err instanceof ApiError) {
    return reply.code(err.status).send({ error: { code: err.code, message: err.message } });
  }
  const message = err instanceof Error ? err.message : "Internal error";
  return reply.code(500).send({ error: { code: "internal_error", message } });
}

export async function registerCollectionsRoutes(fastify: FastifyInstance) {
  const db = () => fastify.db.connection;

  fastify.get("/api/collections", async (_req, reply) => {
    try { return svc.listCollections(db()); } catch (e) { return sendError(reply, e); }
  });

  fastify.post("/api/collections", async (req, reply) => {
    try {
      const parsed = createSchema.safeParse(req.body ?? {});
      if (!parsed.success) return reply.code(400).send({ error: { code: "validation_error", message: parsed.error.issues.map((i) => i.message).join("; ") } });
      return reply.code(201).send(svc.createCollection(db(), parsed.data));
    } catch (e) { return sendError(reply, e); }
  });

  fastify.get("/api/collections/:id", async (req, reply) => {
    try { const { id } = req.params as { id: string }; return svc.getCollection(db(), id); } catch (e) { return sendError(reply, e); }
  });

  fastify.patch("/api/collections/:id", async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const parsed = updateSchema.safeParse(req.body ?? {});
      if (!parsed.success) return reply.code(400).send({ error: { code: "validation_error", message: parsed.error.issues.map((i) => i.message).join("; ") } });
      return svc.updateCollection(db(), id, parsed.data);
    } catch (e) { return sendError(reply, e); }
  });

  fastify.delete("/api/collections/:id", async (req, reply) => {
    try { const { id } = req.params as { id: string }; return svc.deleteCollection(db(), id); } catch (e) { return sendError(reply, e); }
  });

  fastify.post("/api/collections/:id/items", async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const parsed = addItemSchema.safeParse(req.body ?? {});
      if (!parsed.success) return reply.code(400).send({ error: { code: "validation_error", message: parsed.error.issues.map((i) => i.message).join("; ") } });
      return reply.code(200).send(svc.addNoteToCollection(db(), id, parsed.data.noteId));
    } catch (e) { return sendError(reply, e); }
  });

  fastify.put("/api/collections/:id/items", async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const parsed = itemsSchema.safeParse(req.body ?? {});
      if (!parsed.success) return reply.code(400).send({ error: { code: "validation_error", message: parsed.error.issues.map((i) => i.message).join("; ") } });
      return svc.replaceCollectionItems(db(), id, parsed.data.noteIds);
    } catch (e) { return sendError(reply, e); }
  });

  fastify.post("/api/collections/:id/items/reorder", async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const parsed = itemsSchema.safeParse(req.body ?? {});
      if (!parsed.success) return reply.code(400).send({ error: { code: "validation_error", message: parsed.error.issues.map((i) => i.message).join("; ") } });
      return svc.reorderCollectionItems(db(), id, parsed.data.noteIds);
    } catch (e) { return sendError(reply, e); }
  });

  fastify.delete("/api/collections/:id/items/:noteId", async (req, reply) => {
    try {
      const { id, noteId } = req.params as { id: string; noteId: string };
      return svc.removeNoteFromCollection(db(), id, noteId);
    } catch (e) { return sendError(reply, e); }
  });

  // Reading Room picker helper (separate from note content/autosave)
  fastify.get("/api/notes/:id/collections", async (req, reply) => {
    try { const { id } = req.params as { id: string }; return svc.listCollectionsForNote(db(), id); } catch (e) { return sendError(reply, e); }
  });
}
