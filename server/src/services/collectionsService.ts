import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import * as repo from "../repositories/collectionsRepo.ts";
import type { CollectionRow } from "../repositories/collectionsRepo.ts";
import { ApiError, withTx, isUniqueViolation } from "../lib/http.ts";
import { nowIso } from "../lib/notes.ts";

export { ApiError };

const ALLOWED_KINDS = new Set(["note_set"]);

function normKind(v: unknown): string {
  const k = String(v ?? "").trim();
  if (!ALLOWED_KINDS.has(k)) throw new ApiError(400, "validation_error", "collections.kind must be 'note_set'.");
  return k;
}

function normTitle(v: unknown): string {
  const t = String(v ?? "").trim();
  if (!t) throw new ApiError(400, "validation_error", "Collection title is required.");
  if (t.length > 200) throw new ApiError(400, "validation_error", "Collection title is too long (max 200).");
  return t;
}

function normText(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v);
  return s.length > 4000 ? s.slice(0, 4000) : s;
}

function normOpt(v: unknown, max = 128): string | null {
  if (v == null || v === "") return null;
  const s = String(v).trim();
  if (!s) return null;
  return s.length > max ? s.slice(0, max) : s;
}

function normPinned(v: unknown): number {
  if (v === true || v === 1 || v === "1") return 1;
  if (v === false || v === 0 || v === "0" || v == null) return 0;
  throw new ApiError(400, "validation_error", "pinned must be a boolean.");
}

function toCollectionOut(db: DatabaseSync, row: CollectionRow) {
  return { ...row, visibleItemCount: repo.countVisibleItems(db, row.id) };
}

function requireCollection(db: DatabaseSync, id: string): CollectionRow {
  const row = repo.getCollection(db, id);
  if (!row) throw new ApiError(404, "collection_not_found", "Collection not found.");
  return row;
}

function requireLiveNote(db: DatabaseSync, noteId: string) {
  const n = repo.getNote(db, noteId);
  if (!n) throw new ApiError(404, "note_not_found", `Note not found: ${noteId}`);
  if (n.trashed_at) throw new ApiError(409, "note_trashed", `Cannot add a trashed note to a collection: ${noteId}`);
  return n;
}

export function listCollections(db: DatabaseSync) {
  const rows = repo.listCollections(db);
  return { collections: rows.map((r) => toCollectionOut(db, r)) };
}

export function getCollection(db: DatabaseSync, id: string) {
  const row = requireCollection(db, id);
  const items = repo.listItemsWithNotes(db, id);
  // Detail resolves note summaries; hide trashed notes from visible results/count semantics.
  const visibleItems = items.filter((it) => it.note && !it.note.trashed_at).map((it) => ({
    note_id: it.note_id,
    position: it.position,
    added_at: it.added_at,
    note: { ...it.note!, trashed_at: null },
  }));
  return { collection: toCollectionOut(db, row), items: visibleItems };
}

export function createCollection(db: DatabaseSync, input: any) {
  const kind = normKind(input.kind ?? "note_set");
  const title = normTitle(input.title);
  const description = normText(input.description) ?? "";
  const color = normOpt(input.color, 64);
  const icon = normOpt(input.icon, 64);
  const pinned = normPinned(input.pinned ?? 0);
  const now = nowIso();
  return withTx(db, () => {
    if (repo.titleExistsCI(db, title)) {
      throw new ApiError(409, "collection_title_conflict", "A collection with this title already exists (case-insensitive).");
    }
    const row: CollectionRow = { id: crypto.randomUUID(), kind, title, description, color, icon, pinned, created_at: now };
    try {
      repo.insertCollection(db, row);
    } catch (e) {
      if (isUniqueViolation(e)) throw new ApiError(409, "collection_title_conflict", "A collection with this title already exists (case-insensitive).");
      throw e;
    }
    return { collection: toCollectionOut(db, row) };
  });
}

export function updateCollection(db: DatabaseSync, id: string, patch: any) {
  return withTx(db, () => {
    const current = requireCollection(db, id);
    const title = patch.title !== undefined ? normTitle(patch.title) : current.title;
    const kind = patch.kind !== undefined ? normKind(patch.kind) : current.kind;
    const description = patch.description !== undefined ? (normText(patch.description) ?? "") : (current.description ?? "");
    const color = patch.color !== undefined ? normOpt(patch.color, 64) : current.color;
    const icon = patch.icon !== undefined ? normOpt(patch.icon, 64) : current.icon;
    const pinned = patch.pinned !== undefined ? normPinned(patch.pinned) : current.pinned;
    if (repo.titleExistsCI(db, title, id)) {
      throw new ApiError(409, "collection_title_conflict", "A collection with this title already exists (case-insensitive).");
    }
    const next: CollectionRow = { ...current, kind, title, description, color, icon, pinned };
    try {
      repo.updateCollection(db, next);
    } catch (e) {
      if (isUniqueViolation(e)) throw new ApiError(409, "collection_title_conflict", "A collection with this title already exists (case-insensitive).");
      throw e;
    }
    return { collection: toCollectionOut(db, repo.getCollection(db, id)!) };
  });
}

export function deleteCollection(db: DatabaseSync, id: string) {
  return withTx(db, () => {
    requireCollection(db, id);
    repo.deleteCollection(db, id); // cascades memberships only; never deletes notes
    return { deleted: true, id };
  });
}

export function addNoteToCollection(db: DatabaseSync, collectionId: string, noteIdRaw: unknown) {
  const noteId = String(noteIdRaw ?? "").trim();
  if (!noteId) throw new ApiError(400, "validation_error", "noteId is required.");
  return withTx(db, () => {
    requireCollection(db, collectionId);
    requireLiveNote(db, noteId);
    if (repo.itemExists(db, collectionId, noteId)) {
      return getCollection(db, collectionId);
    }
    const pos = repo.nextPosition(db, collectionId);
    repo.addItem(db, collectionId, noteId, pos, nowIso());
    return getCollection(db, collectionId);
  });
}

export function removeNoteFromCollection(db: DatabaseSync, collectionId: string, noteId: string) {
  return withTx(db, () => {
    requireCollection(db, collectionId);
    if (!repo.getNote(db, noteId)) throw new ApiError(404, "note_not_found", "Note not found.");
    repo.removeItem(db, collectionId, noteId);
    return getCollection(db, collectionId);
  });
}

function normalizeNoteIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) throw new ApiError(400, "validation_error", "noteIds must be an array.");
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of raw) {
    const id = String(v ?? "").trim();
    if (!id) continue;
    if (seen.has(id)) continue; // duplicate prevention
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function replaceCollectionItems(db: DatabaseSync, collectionId: string, noteIdsRaw: unknown) {
  const noteIds = normalizeNoteIds(noteIdsRaw);
  return withTx(db, () => {
    requireCollection(db, collectionId);
    for (const nid of noteIds) requireLiveNote(db, nid);
    // Preserve added_at for existing members kept in the set? Spec states restore reappears at previous position; replacement is an explicit operation.
    // For deterministic replace, rebuild with stable positions 1..n in provided order, keeping added_at for retained items.
    const existing = db.prepare(`SELECT note_id, added_at FROM collection_items WHERE collection_id=? AND note_id IS NOT NULL`).all(collectionId) as any[];
    const addedBy = new Map(existing.map((r: any) => [String(r.note_id), String(r.added_at)]));
    const now = nowIso();
    repo.clearItems(db, collectionId);
    let pos = 1;
    for (const nid of noteIds) {
      repo.addItem(db, collectionId, nid, pos++, addedBy.get(nid) ?? now);
    }
    return getCollection(db, collectionId);
  });
}

export function reorderCollectionItems(db: DatabaseSync, collectionId: string, noteIdsRaw: unknown) {
  const noteIds = normalizeNoteIds(noteIdsRaw);
  return withTx(db, () => {
    requireCollection(db, collectionId);
    const existing = db.prepare(`SELECT note_id FROM collection_items WHERE collection_id=? AND note_id IS NOT NULL`).all(collectionId) as any[];
    const existingSet = new Set(existing.map((r: any) => String(r.note_id)));
    if (noteIds.length !== existingSet.size || noteIds.some((id) => !existingSet.has(id))) {
      throw new ApiError(400, "validation_error", "Reorder must include exactly the collection's current note members.");
    }
    let pos = 1;
    for (const nid of noteIds) repo.updateItemPosition(db, collectionId, nid, pos++);
    return getCollection(db, collectionId);
  });
}

// For Reading Room picker: list collections with membership flag/count context.
export function listCollectionsForNote(db: DatabaseSync, noteId: string) {
  const n = repo.getNote(db, noteId);
  if (!n) throw new ApiError(404, "note_not_found", "Note not found.");
  const cols = repo.listCollections(db).map((r) => ({
    ...toCollectionOut(db, r),
    hasNote: !!db.prepare(`SELECT 1 AS x FROM collection_items WHERE collection_id=? AND note_id=?`).get(r.id, noteId),
  }));
  return { note_id: noteId, collections: cols };
}
