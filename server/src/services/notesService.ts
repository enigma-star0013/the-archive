import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import * as repo from "../repositories/notesRepo.ts";
import type { NoteRow } from "../repositories/notesRepo.ts";
import { slugify, excerptFromBody, wordCount, nowIso } from "../lib/notes.ts";
import { normTitle } from "../lib/wikilinks.ts";
import { ApiError, withTx, isUniqueViolation } from "../lib/http.ts";
import * as linksSvc from "./linksService.ts";
import * as searchRepo from "../repositories/searchRepo.ts";
import * as tagsRepo from "../repositories/tagsRepo.ts";

export { ApiError };

function ensureUniqueSlug(db: DatabaseSync, base: string, excludeId?: string): string {
  let slug = slugify(base);
  if (!repo.liveSlugExists(db, slug, excludeId)) return slug;
  for (let i = 2; i < 200; i++) {
    const candidate = `${slug}-${i}`;
    if (!repo.liveSlugExists(db, candidate, excludeId)) return candidate;
  }
  return `${slug}-${crypto.randomUUID().slice(0, 8)}`;
}

function attachTags(db: DatabaseSync, notes: NoteRow[]) {
  return notes.map((n) => ({ ...n, tags: tagsRepo.listTagsForNote(db, n.id) }));
}

function notePayload(db: DatabaseSync, note: NoteRow) {
  return { ...note, tags: tagsRepo.listTagsForNote(db, note.id), ...linksSvc.getNoteLinkData(db, note.id) };
}

export function listNotes(db: DatabaseSync) {
  return { notes: attachTags(db, repo.listLive(db)) };
}

export function listTrash(db: DatabaseSync) {
  return { notes: attachTags(db, repo.listTrashed(db)) };
}

export function getNote(db: DatabaseSync, id: string) {
  const note = repo.getById(db, id);
  if (!note) throw new ApiError(404, "note_not_found", "Note not found.");
  return { note: notePayload(db, note) };
}

export function createNote(db: DatabaseSync, input: { title: string; body?: string; language?: string | null }) {
  const title = input.title.trim();
  const body = input.body ?? "";
  const language = input.language ?? null;
  const now = nowIso();
  return withTx(db, () => {
    if (repo.liveTitleExists(db, title)) {
      throw new ApiError(409, "duplicate_title", "A live note with this title already exists (case-insensitive).");
    }
    const tnorm = normTitle(title);
    linksSvc.assertNoAliasCollisionForLiveTitle(db, tnorm, "00000000-0000-0000-0000-000000000000");
    const id = crypto.randomUUID();
    const slug = ensureUniqueSlug(db, title);
    const row: NoteRow = {
      id, title, slug, body,
      excerpt: excerptFromBody(body),
      language,
      pinned: 0, archived: 0, trashed_at: null,
      version: 1,
      word_count: wordCount(body),
      created_at: now, updated_at: now,
    };
    try {
      repo.insert(db, row);
    } catch (e) {
      if (isUniqueViolation(e)) {
        if (repo.liveTitleExists(db, title)) throw new ApiError(409, "duplicate_title", "A live note with this title already exists (case-insensitive).");
        throw new ApiError(409, "slug_collision", "A slug collision occurred. Please try a different title.");
      }
      throw e;
    }
    linksSvc.assertNoAliasCollisionForLiveTitle(db, tnorm, id);
    linksSvc.dropSelfAliasIfPresent(db, tnorm, id);
    linksSvc.rebuildLinksForSource(db, id, body);
    linksSvc.resolveUnresolvedForNorm(db, tnorm, id);
    searchRepo.upsert(db, id, title, body);
    return { note: notePayload(db, repo.getById(db, id)!) };
  });
}

export function updateNote(db: DatabaseSync, id: string, expectedVersion: number, patch: { title?: string; body?: string; language?: string | null; archived?: boolean; pinned?: boolean }) {
  return withTx(db, () => {
    const current = repo.getById(db, id);
    if (!current) throw new ApiError(404, "note_not_found", "Note not found.");
    if (current.trashed_at) throw new ApiError(409, "note_trashed", "Cannot edit a trashed note. Restore it first.");
    if (current.version !== expectedVersion) {
      throw new ApiError(409, "stale_version", `Stale version: expected ${expectedVersion}, current ${current.version}.`);
    }
    const title = patch.title !== undefined ? patch.title.trim() : current.title;
    const body = patch.body !== undefined ? patch.body : current.body;
    const language = patch.language !== undefined ? patch.language : current.language;
    const archived = patch.archived !== undefined ? (patch.archived ? 1 : 0) : current.archived;
    const pinned = patch.pinned !== undefined ? (patch.pinned ? 1 : 0) : current.pinned;
    const titleChanged = normTitle(title) !== normTitle(current.title) || title !== current.title;
    const oldNorm = normTitle(current.title);
    const newNorm = normTitle(title);

    if (repo.liveTitleExists(db, title, id)) {
      throw new ApiError(409, "duplicate_title", "A live note with this title already exists (case-insensitive).");
    }
    if (newNorm !== oldNorm) {
      linksSvc.assertNoAliasCollisionForLiveTitle(db, newNorm, id);
    }
    const slug = titleChanged ? ensureUniqueSlug(db, title, id) : current.slug;
    const now = nowIso();
    const next: NoteRow = {
      ...current,
      title, body, language, slug,
      excerpt: excerptFromBody(body),
      word_count: wordCount(body),
      archived,
      pinned,
      version: current.version + 1,
      updated_at: now,
    };
    try {
      repo.update(db, next);
    } catch (e) {
      if (isUniqueViolation(e)) {
        if (repo.liveTitleExists(db, title, id)) throw new ApiError(409, "duplicate_title", "A live note with this title already exists (case-insensitive).");
        throw new ApiError(409, "slug_collision", "A slug collision occurred. Please try a different title.");
      }
      throw e;
    }
    if (newNorm !== oldNorm) {
      linksSvc.recordRenameAlias(db, current.title, id);
      linksSvc.dropSelfAliasIfPresent(db, newNorm, id);
      linksSvc.reResolveNorm(db, oldNorm);
    }
    linksSvc.rebuildLinksForSource(db, id, body);
    linksSvc.reResolveNorm(db, newNorm);
    for (const n of linksSvc.noteTitleNorms(title, id, db)) linksSvc.resolveUnresolvedForNorm(db, n, id);
    searchRepo.upsert(db, id, title, body);
    return { note: notePayload(db, repo.getById(db, id)!) };
  });
}

export function trashNote(db: DatabaseSync, id: string) {
  return withTx(db, () => {
    const current = repo.getById(db, id);
    if (!current) throw new ApiError(404, "note_not_found", "Note not found.");
    if (current.trashed_at) return { ok: true };
    const now = nowIso();
    repo.softDelete(db, id, now, current.version + 1, now);
    linksSvc.clearResolvedTarget(db, id);
    for (const n of linksSvc.noteTitleNorms(current.title, id, db)) linksSvc.reResolveNorm(db, n);
    searchRepo.remove(db, id);
    return { ok: true };
  });
}

export function restoreNote(db: DatabaseSync, id: string) {
  return withTx(db, () => {
    const current = repo.getById(db, id);
    if (!current) throw new ApiError(404, "note_not_found", "Note not found.");
    if (!current.trashed_at) return { note: notePayload(db, current) };
    if (repo.liveTitleExists(db, current.title)) {
      throw new ApiError(409, "restore_conflict", "Cannot restore: a live note with this title already exists (case-insensitive). Rename or remove the conflicting note first.");
    }
    const tnorm = normTitle(current.title);
    linksSvc.assertNoAliasCollisionForLiveTitle(db, tnorm, id);
    if (repo.liveSlugExists(db, current.slug)) {
      const fixedSlug = ensureUniqueSlug(db, current.title, id);
      db.prepare(`UPDATE notes SET slug=? WHERE id=?`).run(fixedSlug, id);
    }
    const now = nowIso();
    try {
      repo.restore(db, id, now, current.version + 1);
    } catch (e) {
      if (isUniqueViolation(e)) throw new ApiError(409, "restore_conflict", "Cannot restore due to a title/slug conflict with a live note.");
      throw e;
    }
    linksSvc.resolveUnresolvedForNorm(db, tnorm, id);
    for (const n of linksSvc.noteTitleNorms(current.title, id, db)) linksSvc.reResolveNorm(db, n);
    const note = repo.getById(db, id)!;
    searchRepo.upsert(db, id, note.title, note.body);
    return { note: notePayload(db, note) };
  });
}

export function permanentlyDeleteTrashed(db: DatabaseSync, id: string) {
  return withTx(db, () => {
    const current = repo.getById(db, id);
    if (!current) throw new ApiError(404, "note_not_found", "Note not found.");
    if (!current.trashed_at) {
      throw new ApiError(409, "not_trashed", "Permanent deletion is only allowed for trashed notes. Soft-delete the note first.");
    }
    const norms = linksSvc.noteTitleNorms(current.title, id, db);
    const ok = repo.hardDeleteTrashed(db, id);
    if (!ok) throw new ApiError(404, "note_not_found", "Trashed note not found.");
    searchRepo.remove(db, id);
    for (const n of norms) linksSvc.reResolveNorm(db, n);
    return { ok: true };
  });
}
