import type { DatabaseSync } from "node:sqlite";

export interface NoteRow {
  id: string;
  title: string;
  slug: string;
  body: string;
  excerpt: string;
  language: string | null;
  pinned: number;
  archived: number;
  trashed_at: string | null;
  version: number;
  word_count: number;
  created_at: string;
  updated_at: string;
  cover_media_id?: string | null;
  status?: string;
}

const FIELDS = `id,title,slug,body,excerpt,language,pinned,archived,trashed_at,version,word_count,created_at,updated_at,cover_media_id`;

export function listLive(db: DatabaseSync): NoteRow[] {
  return db.prepare(`SELECT ${FIELDS} FROM notes WHERE trashed_at IS NULL ORDER BY updated_at DESC, id DESC`).all() as unknown as NoteRow[];
}

export function listTrashed(db: DatabaseSync): NoteRow[] {
  return db.prepare(`SELECT ${FIELDS} FROM notes WHERE trashed_at IS NOT NULL ORDER BY trashed_at DESC, updated_at DESC`).all() as unknown as NoteRow[];
}

export function getById(db: DatabaseSync, id: string): NoteRow | undefined {
  return db.prepare(`SELECT ${FIELDS} FROM notes WHERE id=?`).get(id) as unknown as NoteRow | undefined;
}

export function liveTitleExists(db: DatabaseSync, title: string, excludeId?: string): boolean {
  const sql = excludeId
    ? `SELECT 1 AS x FROM notes WHERE trashed_at IS NULL AND lower(title)=lower(?) AND id<>?`
    : `SELECT 1 AS x FROM notes WHERE trashed_at IS NULL AND lower(title)=lower(?)`;
  const row = excludeId ? db.prepare(sql).get(title, excludeId) : db.prepare(sql).get(title);
  return !!row;
}

export function liveSlugExists(db: DatabaseSync, slug: string, excludeId?: string): boolean {
  const sql = excludeId
    ? `SELECT 1 AS x FROM notes WHERE trashed_at IS NULL AND slug=? AND id<>?`
    : `SELECT 1 AS x FROM notes WHERE trashed_at IS NULL AND slug=?`;
  const row = excludeId ? db.prepare(sql).get(slug, excludeId) : db.prepare(sql).get(slug);
  return !!row;
}

export function insert(db: DatabaseSync, row: NoteRow): void {
  db.prepare(`INSERT INTO notes (id,title,slug,body,excerpt,language,pinned,archived,trashed_at,version,word_count,created_at,updated_at,cover_media_id,status)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(row.id,row.title,row.slug,row.body,row.excerpt,row.language,row.pinned,row.archived,row.trashed_at,row.version,row.word_count,row.created_at,row.updated_at,row.cover_media_id ?? null,'active');
}

export function update(db: DatabaseSync, row: NoteRow): void {
  db.prepare(`UPDATE notes SET title=?,slug=?,body=?,excerpt=?,language=?,pinned=?,archived=?,trashed_at=?,version=?,word_count=?,created_at=?,updated_at=?,cover_media_id=? WHERE id=?`)
    .run(row.title,row.slug,row.body,row.excerpt,row.language,row.pinned,row.archived,row.trashed_at,row.version,row.word_count,row.created_at,row.updated_at,row.cover_media_id ?? null,row.id);
}

export function softDelete(db: DatabaseSync, id: string, trashedAt: string, nextVersion: number, updatedAt: string): boolean {
  const r = db.prepare(`UPDATE notes SET trashed_at=?, version=?, updated_at=? WHERE id=? AND trashed_at IS NULL`).run(trashedAt,nextVersion,updatedAt,id);
  return (r as any).changes > 0;
}

export function restore(db: DatabaseSync, id: string, updatedAt: string, nextVersion: number): boolean {
  const r = db.prepare(`UPDATE notes SET trashed_at=NULL, version=?, updated_at=? WHERE id=? AND trashed_at IS NOT NULL`).run(nextVersion,updatedAt,id);
  return (r as any).changes > 0;
}

export function hardDeleteTrashed(db: DatabaseSync, id: string): boolean {
  const r = db.prepare(`DELETE FROM notes WHERE id=? AND trashed_at IS NOT NULL`).run(id);
  return (r as any).changes > 0;
}
