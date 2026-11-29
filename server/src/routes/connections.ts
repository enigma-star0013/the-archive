import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ApiError } from "../lib/http.ts";
import * as svc from "../services/connectionsService.ts";

const schema = z.object({
  type: z.enum(["wikilink", "typed", "book_note", "all"]).optional(),
  noteId: z.string().min(1).optional(),
  bookId: z.string().min(1).optional(),
  direction: z.enum(["outgoing", "incoming", "both"]).optional(),
  limit: z.coerce.number().int().optional(),
  cursor: z.string().optional(),
  sort: z.enum(["row_id", "created_at"]).optional(),
  order: z.enum(["asc", "desc"]).optional(),
});

function sendError(reply: any, err: unknown) {
  if (err instanceof ApiError) return reply.code(err.status).send({ error: { code: err.code, message: err.message } });
  const message = err instanceof Error ? err.message : "Internal error";
  return reply.code(500).send({ error: { code: "internal_error", message } });
}

export async function registerConnectionsRoutes(fastify: FastifyInstance) {
  const db = () => fastify.db.connection;
  fastify.get("/api/connections", async (req, reply) => {
    try {
      const parsed = schema.safeParse(req.query ?? {});
      if (!parsed.success) return reply.code(400).send({ error: { code: "validation_error", message: parsed.error.issues.map(i => i.message).join("; ") } });
      return svc.listConnections(db(), parsed.data);
    } catch (e) { return sendError(reply, e); }
  });
}
