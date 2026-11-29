import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ApiError } from "../lib/http.ts";
import * as tagsSvc from "../services/tagsService.ts";

const createTagSchema = z.object({
  name: z.string(),
  color: z.string().nullable().optional(),
});

const updateTagSchema = z.object({
  name: z.string().optional(),
  color: z.string().nullable().optional(),
}).refine((v) => v.name !== undefined || v.color !== undefined, { message: "At least one field must be provided." });

const replaceTagsSchema = z.object({
  tagIds: z.array(z.string()),
});

function sendError(reply: any, err: unknown) {
  if (err instanceof ApiError) {
    return reply.code(err.status).send({ error: { code: err.code, message: err.message } });
  }
  const message = err instanceof Error ? err.message : "Internal error";
  return reply.code(500).send({ error: { code: "internal_error", message } });
}

export async function registerTagsRoutes(fastify: FastifyInstance) {
  const db = () => fastify.db.connection;

  fastify.get("/api/tags", async (_req, reply) => {
    try { return tagsSvc.listTags(db()); } catch (e) { return sendError(reply, e); }
  });

  fastify.post("/api/tags", async (req, reply) => {
    try {
      const parsed = createTagSchema.safeParse(req.body ?? {});
      if (!parsed.success) return reply.code(400).send({ error: { code: "validation_error", message: parsed.error.issues.map((i) => i.message).join("; ") } });
      const res = tagsSvc.createTag(db(), parsed.data);
      return reply.code(201).send(res);
    } catch (e) { return sendError(reply, e); }
  });

  fastify.patch("/api/tags/:id", async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const parsed = updateTagSchema.safeParse(req.body ?? {});
      if (!parsed.success) return reply.code(400).send({ error: { code: "validation_error", message: parsed.error.issues.map((i) => i.message).join("; ") } });
      return tagsSvc.updateTag(db(), id, parsed.data);
    } catch (e) { return sendError(reply, e); }
  });

  fastify.delete("/api/tags/:id", async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      return tagsSvc.deleteTag(db(), id);
    } catch (e) { return sendError(reply, e); }
  });

  fastify.get("/api/notes/:id/tags", async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      return tagsSvc.getNoteTags(db(), id);
    } catch (e) { return sendError(reply, e); }
  });

  fastify.put("/api/notes/:id/tags", async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const parsed = replaceTagsSchema.safeParse(req.body ?? {});
      if (!parsed.success) return reply.code(400).send({ error: { code: "validation_error", message: parsed.error.issues.map((i) => i.message).join("; ") } });
      return tagsSvc.replaceNoteTags(db(), id, parsed.data.tagIds);
    } catch (e) { return sendError(reply, e); }
  });

  fastify.post("/api/notes/:id/tags/:tagId", async (req, reply) => {
    try {
      const { id, tagId } = req.params as { id: string; tagId: string };
      return tagsSvc.addNoteTag(db(), id, tagId);
    } catch (e) { return sendError(reply, e); }
  });

  fastify.delete("/api/notes/:id/tags/:tagId", async (req, reply) => {
    try {
      const { id, tagId } = req.params as { id: string; tagId: string };
      return tagsSvc.removeNoteTag(db(), id, tagId);
    } catch (e) { return sendError(reply, e); }
  });
}
