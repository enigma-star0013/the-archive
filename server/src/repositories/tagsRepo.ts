import type { DatabaseSync } from "node:sqlite";

export interface TagRow {
  id: string;
  name: string;
  color: string | null;
}

export function listTags(db: DatabaseSync): TagRow[] {
  return db.prepare(`SELECT id,name,color FROM tags ORDER BY lower(name) ASC, name ASC, id ASC`).all() as unknown as TagRow[];
}

export function getTagById(db: DatabaseSync, id: string): TagRow | undefined {
  return db.prepare(`SELECT id,name,color FROM tags WHERE id=?`).get(id) as unknown as TagRow | undefined;
}

export function getTagByNameCI(db: DatabaseSync, name: string, excludeId?: string): TagRow | undefined {
  const sql = excludeId
    ? `SELECT id,name,color FROM tags WHERE lower(name)=lower(?) AND id<>?`
    : `SELECT id,name,color FROM tags WHERE lower(name)=lower(?)`;
  return (excludeId ? db.prepare(sql).get(name, excludeId) : db.prepare(sql).get(name)) as unknown as TagRow | undefined;
}

export function insertTag(db: DatabaseSync, row: TagRow): void {
  db.prepare(`INSERT INTO tags (id,name,color) VALUES (?,?,?)`).run(row.id, row.name, row.color);
}

export function updateTag(db: DatabaseSync, row: TagRow): boolean {
  const r = db.prepare(`UPDATE tags SET name=?, color=? WHERE id=?`).run(row.name, row.color, row.id);
  return (r as any).changes > 0;
}

export function deleteTag(db: DatabaseSync, id: string): boolean {
  const r = db.prepare(`DELETE FROM tags WHERE id=?`).run(id);
  return (r as any).changes > 0;
}

export function listTagsForNote(db: DatabaseSync, noteId: string): TagRow[] {
  return db.prepare(
    `SELECT t.id,t.name,t.color
     FROM tags t
     JOIN note_tags nt ON nt.tag_id = t.id
     WHERE nt.note_id = ?
     ORDER BY lower(t.name) ASC, t.name ASC, t.id ASC`,
  ).all(noteId) as unknown as TagRow[];
}

export function noteExists(db: DatabaseSync, noteId: string): boolean {
  return !!db.prepare(`SELECT 1 AS x FROM notes WHERE id=?`).get(noteId);
}

export function noteIsLive(db: DatabaseSync, noteId: string): boolean {
  return !!db.prepare(`SELECT 1 AS x FROM notes WHERE id=? AND trashed_at IS NULL`).get(noteId);
}

export function replaceNoteTags(db: DatabaseSync, noteId: string, tagIds: string[]): void {
  db.prepare(`DELETE FROM note_tags WHERE note_id=?`).run(noteId);
  const ins = db.prepare(`INSERT OR IGNORE INTO note_tags (note_id,tag_id) VALUES (?,?)`);
  for (const tid of tagIds) ins.run(noteId, tid);
}

export function addNoteTag(db: DatabaseSync, noteId: string, tagId: string): void {
  db.prepare(`INSERT OR IGNORE INTO note_tags (note_id,tag_id) VALUES (?,?)`).run(noteId, tagId);
}

export function removeNoteTag(db: DatabaseSync, noteId: string, tagId: string): boolean {
  const r = db.prepare(`DELETE FROM note_tags WHERE note_id=? AND tag_id=?`).run(noteId, tagId);
  return (r as any).changes > 0;
}
