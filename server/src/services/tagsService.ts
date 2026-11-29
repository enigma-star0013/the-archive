import type { DatabaseSync } from "node:sqlite";
import { nanoid } from "nanoid";
import { ApiError, withTx, isUniqueViolation } from "../lib/http.ts";
import * as repo from "../repositories/tagsRepo.ts";
import type { TagRow } from "../repositories/tagsRepo.ts";

function normalizeName(raw: unknown): string {
  const s = String(raw ?? "").trim().replace(/\s+/g, " ");
  if (!s) throw new ApiError(400, "validation_error", "Tag name is required.");
  if (s.length > 80) throw new ApiError(400, "validation_error", "Tag name is too long (max 80).");
  return s;
}

function normalizeColor(raw: unknown): string | null {
  if (raw == null || raw === "") return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (s.length > 32) throw new ApiError(400, "validation_error", "Tag color is too long.");
  return s;
}

function requireNote(db: DatabaseSync, noteId: string): void {
  if (!repo.noteExists(db, noteId)) throw new ApiError(404, "note_not_found", "Note not found.");
}

function requireLiveNote(db: DatabaseSync, noteId: string): void {
  requireNote(db, noteId);
  if (!repo.noteIsLive(db, noteId)) throw new ApiError(409, "note_trashed", "Cannot modify tags for a trashed note.");
}

export function listTags(db: DatabaseSync) {
  return { tags: repo.listTags(db) };
}

export function createTag(db: DatabaseSync, input: { name?: unknown; color?: unknown }) {
  const name = normalizeName(input.name);
  const color = normalizeColor(input.color);
  return withTx(db, () => {
    const existing = repo.getTagByNameCI(db, name);
    if (existing) throw new ApiError(409, "tag_name_conflict", "A tag with this name already exists.");
    const tag: TagRow = { id: nanoid(), name, color };
    try {
      repo.insertTag(db, tag);
    } catch (e) {
      if (isUniqueViolation(e)) throw new ApiError(409, "tag_name_conflict", "A tag with this name already exists.");
      throw e;
    }
    return { tag };
  });
}

export function updateTag(db: DatabaseSync, id: string, input: { name?: unknown; color?: unknown }) {
  const name = input.name !== undefined ? normalizeName(input.name) : undefined;
  const colorProvided = Object.prototype.hasOwnProperty.call(input, "color");
  const color = colorProvided ? normalizeColor(input.color) : undefined;
  return withTx(db, () => {
    const current = repo.getTagById(db, id);
    if (!current) throw new ApiError(404, "tag_not_found", "Tag not found.");
    const nextName = name ?? current.name;
    const nextColor = colorProvided ? (color ?? null) : current.color;
    if (name !== undefined) {
      const conflict = repo.getTagByNameCI(db, nextName, id);
      if (conflict) throw new ApiError(409, "tag_name_conflict", "A tag with this name already exists.");
    }
    const next: TagRow = { id, name: nextName, color: nextColor };
    try {
      repo.updateTag(db, next);
    } catch (e) {
      if (isUniqueViolation(e)) throw new ApiError(409, "tag_name_conflict", "A tag with this name already exists.");
      throw e;
    }
    return { tag: next };
  });
}

export function deleteTag(db: DatabaseSync, id: string) {
  return withTx(db, () => {
    const current = repo.getTagById(db, id);
    if (!current) throw new ApiError(404, "tag_not_found", "Tag not found.");
    repo.deleteTag(db, id); // note_tags cascade via FK
    return { deleted: true, id };
  });
}

export function getNoteTags(db: DatabaseSync, noteId: string) {
  requireNote(db, noteId);
  return { note_id: noteId, tags: repo.listTagsForNote(db, noteId) };
}

function uniqueTagIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) throw new ApiError(400, "validation_error", "tagIds must be an array.");
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of raw) {
    const id = String(v ?? "").trim();
    if (!id) continue;
    if (!seen.has(id)) { seen.add(id); out.push(id); }
  }
  return out;
}

export function replaceNoteTags(db: DatabaseSync, noteId: string, tagIdsRaw: unknown) {
  const tagIds = uniqueTagIds(tagIdsRaw);
  return withTx(db, () => {
    requireLiveNote(db, noteId);
    for (const tid of tagIds) {
      if (!repo.getTagById(db, tid)) throw new ApiError(404, "tag_not_found", `Tag not found: ${tid}`);
    }
    repo.replaceNoteTags(db, noteId, tagIds);
    return { note_id: noteId, tags: repo.listTagsForNote(db, noteId) };
  });
}

export function addNoteTag(db: DatabaseSync, noteId: string, tagId: string) {
  return withTx(db, () => {
    requireLiveNote(db, noteId);
    if (!repo.getTagById(db, tagId)) throw new ApiError(404, "tag_not_found", "Tag not found.");
    repo.addNoteTag(db, noteId, tagId);
    return { note_id: noteId, tags: repo.listTagsForNote(db, noteId) };
  });
}

export function removeNoteTag(db: DatabaseSync, noteId: string, tagId: string) {
  return withTx(db, () => {
    requireLiveNote(db, noteId);
    if (!repo.getTagById(db, tagId)) throw new ApiError(404, "tag_not_found", "Tag not found.");
    repo.removeNoteTag(db, noteId, tagId);
    return { note_id: noteId, tags: repo.listTagsForNote(db, noteId) };
  });
}
