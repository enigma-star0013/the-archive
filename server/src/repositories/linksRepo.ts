import type { DatabaseSync } from "node:sqlite";

export interface BacklinkRow {
  id: string;
  title: string;
  slug: string;
  updated_at: string;
}

export interface UnresolvedRow {
  raw_target: string;
  target_norm: string;
  occurrence: number;
}

export interface OutgoingRow {
  occurrence: number;
  raw_target: string;
  target_norm: string;
  target_note_id: string | null;
  target_title: string | null;
  target_slug: string | null;
  target_live: number | null;
}

export function deleteLinksForSource(db: DatabaseSync, sourceId: string): void {
  db.prepare(`DELETE FROM note_links WHERE source_id=?`).run(sourceId);
}

export function insertLink(db: DatabaseSync, sourceId: string, occurrence: number, raw: string, norm: string, targetId: string | null): void {
  db.prepare(`INSERT INTO note_links (source_id, occurrence, raw_target, target_norm, target_note_id) VALUES (?,?,?,?,?)`)
    .run(sourceId, occurrence, raw, norm, targetId);
}

export function setTargetForNorm(db: DatabaseSync, norm: string, targetId: string | null): void {
  db.prepare(`UPDATE note_links SET target_note_id=? WHERE target_norm=?`).run(targetId, norm);
}

export function clearTargetForNote(db: DatabaseSync, noteId: string): void {
  db.prepare(`UPDATE note_links SET target_note_id=NULL WHERE target_note_id=?`).run(noteId);
}

export function outgoingForSource(db: DatabaseSync, sourceId: string): OutgoingRow[] {
  return db.prepare(`
    SELECT l.occurrence, l.raw_target, l.target_norm, l.target_note_id,
           t.title AS target_title, t.slug AS target_slug,
           CASE WHEN t.id IS NOT NULL AND t.trashed_at IS NULL THEN 1 ELSE 0 END AS target_live
    FROM note_links l
    LEFT JOIN notes t ON t.id = l.target_note_id
    WHERE l.source_id = ?
    ORDER BY l.occurrence ASC
  `).all(sourceId) as unknown as OutgoingRow[];
}

export function unresolvedForSource(db: DatabaseSync, sourceId: string): UnresolvedRow[] {
  return db.prepare(`
    SELECT DISTINCT l.raw_target, l.target_norm, MIN(l.occurrence) AS occurrence
    FROM note_links l
    LEFT JOIN notes t ON t.id = l.target_note_id AND t.trashed_at IS NULL
    WHERE l.source_id = ? AND t.id IS NULL
    GROUP BY l.target_norm, l.raw_target
    ORDER BY occurrence ASC
  `).all(sourceId) as unknown as UnresolvedRow[];
}

export function backlinksTo(db: DatabaseSync, targetId: string): BacklinkRow[] {
  return db.prepare(`
    SELECT DISTINCT s.id, s.title, s.slug, s.updated_at
    FROM note_links l
    JOIN notes s ON s.id = l.source_id AND s.trashed_at IS NULL
    WHERE l.target_note_id = ?
    ORDER BY s.updated_at DESC, s.id DESC
  `).all(targetId) as unknown as BacklinkRow[];
}

export function getAlias(db: DatabaseSync, normAlias: string): { note_id: string; display_title: string | null } | undefined {
  return db.prepare(`SELECT note_id, display_title FROM note_aliases WHERE alias=?`).get(normAlias) as any;
}

export function upsertAlias(db: DatabaseSync, normAlias: string, noteId: string, displayTitle: string): void {
  db.prepare(`INSERT INTO note_aliases (alias, note_id, display_title) VALUES (?,?,?)
    ON CONFLICT(alias) DO UPDATE SET note_id=excluded.note_id, display_title=excluded.display_title`)
    .run(normAlias, noteId, displayTitle);
}

export function deleteAlias(db: DatabaseSync, normAlias: string): void {
  db.prepare(`DELETE FROM note_aliases WHERE alias=?`).run(normAlias);
}

export function aliasesPointingTo(db: DatabaseSync, noteId: string): { alias: string; display_title: string | null }[] {
  return db.prepare(`SELECT alias, display_title FROM note_aliases WHERE note_id=?`).all(noteId) as any;
}
