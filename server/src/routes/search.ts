import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ApiError } from "../lib/http.ts";
import * as searchSvc from "../services/searchService.ts";

const searchSchema = z.object({
  q: z.string().optional(),
  limit: z.coerce.number().int().optional(),
  offset: z.coerce.number().int().optional(),
  archived: z.enum(["exclude", "include", "only"]).optional(),
  pinned: z.union([z.enum(["only"]), z.literal("1"), z.literal("true"), z.literal(true), z.literal(false)]).optional(),
  language: z.string().trim().min(1).max(32).optional(),
});

function sendError(reply: any, err: unknown) {
  if (err instanceof ApiError) {
    return reply.code(err.status).send({ error: { code: err.code, message: err.message } });
  }
  const message = err instanceof Error ? err.message : "Internal error";
  return reply.code(500).send({ error: { code: "internal_error", message } });
}

export async function registerSearchRoutes(fastify: FastifyInstance) {
  const db = () => fastify.db.connection;

  fastify.get("/api/search", async (req, reply) => {
    try {
      const parsed = searchSchema.safeParse(req.query ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: "validation_error", message: parsed.error.issues.map((i) => i.message).join("; ") },
        });
      }
      return searchSvc.searchNotes(db(), parsed.data);
    } catch (e) {
      return sendError(reply, e);
    }
  });
}
