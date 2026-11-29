import type { DatabaseSync } from "node:sqlite";

export interface CollectionRow {
  id: string;
  kind: string;
  title: string;
  description: string | null;
  color: string | null;
  icon: string | null;
  pinned: number;
  created_at: string;
}

export interface CollectionItemRow {
  collection_id: string;
  note_id: string | null;
  book_id: string | null;
  position: number;
  added_at: string;
}

export interface NoteSummaryRow {
  id: string;
  title: string;
  slug: string;
  excerpt: string;
  updated_at: string;
  pinned: number;
  archived: number;
  version: number;
  cover_media_id: string | null;
  trashed_at: string | null;
}

const C_FIELDS = `id,kind,title,description,color,icon,pinned,created_at`;

export function listCollections(db: DatabaseSync): CollectionRow[] {
  return db
    .prepare(`SELECT ${C_FIELDS} FROM collections ORDER BY pinned DESC, lower(title) ASC, title ASC, id ASC`)
    .all() as unknown as CollectionRow[];
}

export function getCollection(db: DatabaseSync, id: string): CollectionRow | undefined {
  return db.prepare(`SELECT ${C_FIELDS} FROM collections WHERE id=?`).get(id) as unknown as CollectionRow | undefined;
}

export function titleExistsCI(db: DatabaseSync, title: string, excludeId?: string): boolean {
  const sql = excludeId
    ? `SELECT 1 AS x FROM collections WHERE lower(title)=lower(?) AND id<>?`
    : `SELECT 1 AS x FROM collections WHERE lower(title)=lower(?)`;
  const row = excludeId ? db.prepare(sql).get(title, excludeId) : db.prepare(sql).get(title);
  return !!row;
}

export function insertCollection(db: DatabaseSync, row: CollectionRow): void {
  db.prepare(`INSERT INTO collections (id,kind,title,description,color,icon,pinned,created_at) VALUES (?,?,?,?,?,?,?,?)`)
    .run(row.id, row.kind, row.title, row.description ?? "", row.color, row.icon, row.pinned, row.created_at);
}

export function updateCollection(db: DatabaseSync, row: CollectionRow): boolean {
  const r = db.prepare(`UPDATE collections SET kind=?, title=?, description=?, color=?, icon=?, pinned=? WHERE id=?`)
    .run(row.kind, row.title, row.description ?? "", row.color, row.icon, row.pinned, row.id);
  return (r as any).changes > 0;
}

export function deleteCollection(db: DatabaseSync, id: string): boolean {
  const r = db.prepare(`DELETE FROM collections WHERE id=?`).run(id);
  return (r as any).changes > 0;
}

export function getLiveNote(db: DatabaseSync, noteId: string): NoteSummaryRow | undefined {
  return db
    .prepare(`SELECT id,title,slug,excerpt,updated_at,pinned,archived,version,cover_media_id,trashed_at FROM notes WHERE id=? AND trashed_at IS NULL`)
    .get(noteId) as unknown as NoteSummaryRow | undefined;
}

export function getNote(db: DatabaseSync, noteId: string): NoteSummaryRow | undefined {
  return db
    .prepare(`SELECT id,title,slug,excerpt,updated_at,pinned,archived,version,cover_media_id,trashed_at FROM notes WHERE id=?`)
    .get(noteId) as unknown as NoteSummaryRow | undefined;
}

export function countVisibleItems(db: DatabaseSync, collectionId: string): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS c
       FROM collection_items ci
       JOIN notes n ON n.id = ci.note_id
       WHERE ci.collection_id = ? AND n.trashed_at IS NULL`,
    )
    .get(collectionId) as unknown as { c: number } | undefined;
  return row?.c ?? 0;
}

export function listItemsWithNotes(db: DatabaseSync, collectionId: string): Array<CollectionItemRow & { note: NoteSummaryRow | null }> {
  return db
    .prepare(
      `SELECT ci.collection_id, ci.note_id, ci.book_id, ci.position, ci.added_at,
              n.id AS n_id, n.title AS n_title, n.slug AS n_slug, n.excerpt AS n_excerpt,
              n.updated_at AS n_updated_at, n.pinned AS n_pinned, n.archived AS n_archived,
              n.version AS n_version, n.cover_media_id AS n_cover_media_id, n.trashed_at AS n_trashed_at
       FROM collection_items ci
       LEFT JOIN notes n ON n.id = ci.note_id
       WHERE ci.collection_id = ?
       ORDER BY ci.position ASC, ci.added_at ASC, COALESCE(ci.note_id, ci.book_id, '') ASC`,
    )
    .all(collectionId)
    .map((r: any) => ({
      collection_id: r.collection_id,
      note_id: r.note_id,
      book_id: r.book_id,
      position: r.position,
      added_at: r.added_at,
      note: r.n_id
        ? {
            id: r.n_id,
            title: r.n_title,
            slug: r.n_slug,
            excerpt: r.n_excerpt,
            updated_at: r.n_updated_at,
            pinned: r.n_pinned,
            archived: r.n_archived,
            version: r.n_version,
            cover_media_id: r.n_cover_media_id,
            trashed_at: r.n_trashed_at,
          }
        : null,
    })) as Array<CollectionItemRow & { note: NoteSummaryRow | null }>;
}

export function itemExists(db: DatabaseSync, collectionId: string, noteId: string): boolean {
  return !!db.prepare(`SELECT 1 AS x FROM collection_items WHERE collection_id=? AND note_id=?`).get(collectionId, noteId);
}

export function addItem(db: DatabaseSync, collectionId: string, noteId: string, position: number, addedAt: string): void {
  db.prepare(`INSERT OR IGNORE INTO collection_items (collection_id,note_id,book_id,position,added_at) VALUES (?,?,NULL,?,?)`)
    .run(collectionId, noteId, position, addedAt);
}

export function removeItem(db: DatabaseSync, collectionId: string, noteId: string): boolean {
  const r = db.prepare(`DELETE FROM collection_items WHERE collection_id=? AND note_id=?`).run(collectionId, noteId);
  return (r as any).changes > 0;
}

export function clearItems(db: DatabaseSync, collectionId: string): void {
  db.prepare(`DELETE FROM collection_items WHERE collection_id=?`).run(collectionId);
}

export function nextPosition(db: DatabaseSync, collectionId: string): number {
  const row = db.prepare(`SELECT COALESCE(MAX(position), 0) + 1 AS p FROM collection_items WHERE collection_id=?`).get(collectionId) as any;
  return row?.p ?? 1;
}

export function updateItemPosition(db: DatabaseSync, collectionId: string, noteId: string, position: number): boolean {
  const r = db.prepare(`UPDATE collection_items SET position=? WHERE collection_id=? AND note_id=?`).run(position, collectionId, noteId);
  return (r as any).changes > 0;
}
