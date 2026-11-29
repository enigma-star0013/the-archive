import type { DatabaseSync } from "node:sqlite";
import { normalizeSearchText } from "../lib/searchNormalize.ts";

export interface SearchRow {
  note_id: string;
  score: number;
  title: string;
  body: string;
  excerpt: string;
  slug: string;
  updated_at: string;
  archived: number;
  pinned: number;
  language: string | null;
}

export function upsert(db: DatabaseSync, noteId: string, title: string, body: string): void {
  db.prepare(`DELETE FROM notes_fts WHERE note_id = ?`).run(noteId);
  db.prepare(`INSERT INTO notes_fts (note_id, title, body) VALUES (?, ?, ?)`).run(
    noteId,
    normalizeSearchText(title ?? ""),
    normalizeSearchText(body ?? ""),
  );
}

export function remove(db: DatabaseSync, noteId: string): void {
  db.prepare(`DELETE FROM notes_fts WHERE note_id = ?`).run(noteId);
}

export function hasFtsTable(db: DatabaseSync): boolean {
  const row = db.prepare(`SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name='notes_fts'`).get() as any;
  return !!row;
}

export function countIndexed(db: DatabaseSync): number {
  if (!hasFtsTable(db)) return 0;
  const row = db.prepare(`SELECT COUNT(*) AS n FROM notes_fts`).get() as any;
  return Number(row?.n ?? 0);
}

export interface RebuildResult {
  ok: boolean;
  phase: string;
  sourceCount: number;
  indexedCount: number;
  noteIds: string[];
  preCommitValidated: boolean;
  committed: boolean;
  rolledBack: boolean;
  error: string | null;
}

// M5-B: staged, idempotent FTS rebuild from source-of-truth notes (trashed excluded).
// Normalizes title/body for index; preserves original notes. Validates staging,
// replaces live contents in BEGIN IMMEDIATE tx, and validates INSIDE tx before COMMIT.
// On any failure rolls back and preserves previous live index. Never drops notes_fts.
export function rebuildSearchIndex(
  db: DatabaseSync,
  opts?: { preCommitMatchChecks?: Array<(db: DatabaseSync) => boolean> },
): RebuildResult {
  const STAGE = "notes_fts_stage";
  const checks = opts?.preCommitMatchChecks ?? [];
  const fail = (phase: string, sourceCount: number, noteIds: string[], error: string, extra?: Partial<RebuildResult>): RebuildResult => ({
    ok: false, phase, sourceCount, indexedCount: 0, noteIds, preCommitValidated: false, committed: false, rolledBack: false, error, ...extra,
  });
  try { db.exec(`DROP TABLE IF EXISTS ${STAGE}`); } catch (e: any) { return fail("stale_cleanup", 0, [], String(e?.message ?? e)); }
  try {
    const src = db.prepare(`SELECT id, title, body FROM notes WHERE trashed_at IS NULL ORDER BY id ASC`).all() as Array<{ id: string; title: string; body: string }>;
    const sourceCount = src.length;
    const noteIds = src.map((r) => r.id);
    db.exec(`CREATE VIRTUAL TABLE ${STAGE} USING fts5(note_id UNINDEXED, title, body, tokenize='unicode61')`);
    const ins = db.prepare(`INSERT INTO ${STAGE} (note_id, title, body) VALUES (?, ?, ?)`);
    for (const r of src) ins.run(r.id, normalizeSearchText(r.title ?? ""), normalizeSearchText(r.body ?? ""));
    const stCount = Number((db.prepare(`SELECT COUNT(*) AS c FROM ${STAGE}`).get() as any)?.c ?? 0);
    const stIds = (db.prepare(`SELECT note_id FROM ${STAGE} ORDER BY note_id`).all() as Array<{ note_id: string }>).map((r) => r.note_id);
    const stDup = (db.prepare(`SELECT note_id, COUNT(*) c FROM ${STAGE} GROUP BY note_id HAVING c>1`).all() as any[]).length;
    if (stCount !== sourceCount || stDup > 0 || stIds.join("\n") !== noteIds.join("\n")) {
      try { db.exec(`DROP TABLE IF EXISTS ${STAGE}`); } catch {}
      return fail("staging_validation", sourceCount, noteIds, "Staging validation failed (count/id/duplicate mismatch).");
    }
    db.exec("BEGIN IMMEDIATE");
    let committed = false;
    try {
      db.exec("DELETE FROM notes_fts");
      db.exec(`INSERT INTO notes_fts (note_id, title, body) SELECT note_id, title, body FROM ${STAGE}`);
      // PRE-COMMIT validation inside tx (required). COMMIT only if all pass.
      const liveCount = Number((db.prepare(`SELECT COUNT(*) AS c FROM notes_fts`).get() as any)?.c ?? 0);
      const liveIds = (db.prepare(`SELECT note_id FROM notes_fts ORDER BY note_id`).all() as Array<{ note_id: string }>).map((r) => r.note_id);
      const liveDup = (db.prepare(`SELECT note_id, COUNT(*) c FROM notes_fts GROUP BY note_id HAVING c>1`).all() as any[]).length;
      let preOk = liveCount === sourceCount && liveDup === 0 && liveIds.join("\n") === noteIds.join("\n");
      if (preOk) {
        for (const ck of checks) { if (!ck(db)) { preOk = false; break; } }
      }
      if (!preOk) throw new Error("PRE_COMMIT_VALIDATION_FAILED");
      db.exec("COMMIT");
      committed = true;
      try { db.exec(`DROP TABLE IF EXISTS ${STAGE}`); } catch {}
      return { ok: true, phase: "committed", sourceCount, indexedCount: liveCount, noteIds, preCommitValidated: true, committed: true, rolledBack: false, error: null };
    } catch (e: any) {
      try { db.exec("ROLLBACK"); } catch {}
      try { db.exec(`DROP TABLE IF EXISTS ${STAGE}`); } catch {}
      return fail("replacement", sourceCount, noteIds, String(e?.message ?? e), { preCommitValidated: false, committed, rolledBack: true });
    }
  } catch (e: any) {
    try { db.exec(`DROP TABLE IF EXISTS ${STAGE}`); } catch {}
    return fail("staging", 0, [], String(e?.message ?? e));
  }
}

export function search(
  db: DatabaseSync,
  matchExpr: string,
  opts: { archived: "exclude" | "include" | "only"; pinnedOnly: boolean; language: string | null; limit: number; offset: number },
): { rows: SearchRow[]; total: number } {
  const where: string[] = ["notes_fts MATCH ?", "n.trashed_at IS NULL"];
  const params: any[] = [matchExpr];
  if (opts.archived === "exclude") where.push("n.archived = 0");
  else if (opts.archived === "only") where.push("n.archived = 1");
  if (opts.pinnedOnly) where.push("n.pinned = 1");
  if (opts.language) { where.push("n.language = ?"); params.push(opts.language); }

  const from = `FROM notes_fts JOIN notes n ON n.id = notes_fts.note_id WHERE ${where.join(" AND ")}`;
  const totalRow = db.prepare(`SELECT COUNT(*) AS n ${from}`).get(...params) as any;
  const total = Number(totalRow?.n ?? 0);

  // bm25(notes_fts): smaller is better. Weight title higher than body.
  const rows = db.prepare(
    `SELECT notes_fts.note_id, bm25(notes_fts, 10.0, 1.0) AS score,
            n.title, n.body, n.excerpt, n.slug, n.updated_at, n.archived, n.pinned, n.language
     ${from}
     ORDER BY score ASC, n.updated_at DESC, n.id ASC
     LIMIT ? OFFSET ?`,
  ).all(...params, opts.limit, opts.offset) as unknown as SearchRow[];
  return { rows, total };
}
