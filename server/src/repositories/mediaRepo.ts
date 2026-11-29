import type { DatabaseSync } from "node:sqlite";

export interface MediaRow {
  id: string;
  kind: string;
  rel_path: string;
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  sha256: string;
  created_at: string;
}

export function getById(db: DatabaseSync, id: string): MediaRow | undefined {
  return db.prepare(`SELECT id,kind,rel_path,mime,bytes,width,height,sha256,created_at FROM media WHERE id=?`).get(id) as unknown as MediaRow | undefined;
}
export function getBySha(db: DatabaseSync, sha256: string): MediaRow | undefined {
  return db.prepare(`SELECT id,kind,rel_path,mime,bytes,width,height,sha256,created_at FROM media WHERE sha256=?`).get(sha256) as unknown as MediaRow | undefined;
}
export function insert(db: DatabaseSync, row: MediaRow): void {
  db.prepare(`INSERT INTO media (id,kind,rel_path,mime,bytes,width,height,sha256,created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(row.id, row.kind, row.rel_path, row.mime, row.bytes, row.width, row.height, row.sha256, row.created_at);
}
export function allCommitted(db: DatabaseSync): MediaRow[] {
  return db.prepare(`SELECT id,kind,rel_path,mime,bytes,width,height,sha256,created_at FROM media ORDER BY id`).all() as unknown as MediaRow[];
}

export interface MediaJournalRow {
  id: string; op: string; state: string; media_id: string | null; sha256: string | null;
  stage_path: string | null; target_rel_path: string | null; note_id: string | null; details: string; created_at: string; updated_at: string;
}
export function insertJournal(db: DatabaseSync, j: MediaJournalRow) {
  db.prepare(`INSERT INTO media_journal (id,op,state,media_id,sha256,stage_path,target_rel_path,note_id,details,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run(j.id, j.op, j.state, j.media_id, j.sha256, j.stage_path, j.target_rel_path, j.note_id, j.details, j.created_at, j.updated_at);
}
export function updateJournalState(db: DatabaseSync, id: string, state: string, details: string, updatedAt: string) {
  db.prepare(`UPDATE media_journal SET state=?, details=?, updated_at=? WHERE id=?`).run(state, details, updatedAt, id);
}
export function pendingJournals(db: DatabaseSync): MediaJournalRow[] {
  return db.prepare(`SELECT * FROM media_journal WHERE state IN ('staged','committing') ORDER BY created_at ASC`).all() as unknown as MediaJournalRow[];
}
export function allJournals(db: DatabaseSync): MediaJournalRow[] {
  return db.prepare(`SELECT * FROM media_journal ORDER BY created_at DESC LIMIT 200`).all() as unknown as MediaJournalRow[];
}
