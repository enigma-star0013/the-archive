import type { DatabaseSync } from "node:sqlite";

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function withTx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const r = fn();
    db.exec("COMMIT");
    return r;
  } catch (e) {
    try { db.exec("ROLLBACK"); } catch {}
    throw e;
  }
}

export function isUniqueViolation(e: unknown): boolean {
  const m = String((e as any)?.message ?? e);
  return /UNIQUE constraint failed|constraint failed/i.test(m);
}
