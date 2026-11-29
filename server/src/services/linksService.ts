import type { DatabaseSync } from "node:sqlite";
import { normTitle, extractWikilinks } from "../lib/wikilinks.ts";
import * as links from "../repositories/linksRepo.ts";
import { ApiError } from "./notesService.ts";

export function resolveNormToLiveNoteId(db: DatabaseSync, norm: string): string | null {
  // Live title wins/matches first (consistent). Ambiguity between live titles and aliases
  // must be prevented at mutation time; if it somehow exists, prefer live title.
  const live = db.prepare(`SELECT id, title FROM notes WHERE trashed_at IS NULL`).all() as { id: string; title: string }[];
  for (const n of live) {
    if (normTitle(n.title) === norm) return n.id;
  }
  const al = links.getAlias(db, norm);
  if (al) {
    const owner = db.prepare(`SELECT id, trashed_at FROM notes WHERE id=?`).get(al.note_id) as { id: string; trashed_at: string | null } | undefined;
    if (owner && !owner.trashed_at) return owner.id;
  }
  return null;
}

export function resolveNorm(db: DatabaseSync, norm: string): { kind: "note"; id: string } | { kind: "unresolved" } {
  const id = resolveNormToLiveNoteId(db, norm);
  return id ? { kind: "note", id } : { kind: "unresolved" };
}

export function rebuildLinksForSource(db: DatabaseSync, sourceId: string, body: string): void {
  const extracted = extractWikilinks(body);
  links.deleteLinksForSource(db, sourceId);
  for (const l of extracted) {
    const targetId = resolveNormToLiveNoteId(db, l.targetNorm);
    links.insertLink(db, sourceId, l.occurrence, l.rawTarget, l.targetNorm, targetId);
  }
}

export function reResolveNorm(db: DatabaseSync, norm: string): void {
  const targetId = resolveNormToLiveNoteId(db, norm);
  links.setTargetForNorm(db, norm, targetId);
}

/** When a live note with this normalized title becomes available (create/restore/rename-to),
 *  point unresolved links at it. */
export function resolveUnresolvedForNorm(db: DatabaseSync, norm: string, noteId: string): void {
  links.setTargetForNorm(db, norm, noteId);
}

/** When a note becomes non-resolvable as a live target (trash), clear its target refs;
 *  callers should re-resolve norms if an alias might take over (we prevent ambiguity). */
export function clearResolvedTarget(db: DatabaseSync, noteId: string): void {
  links.clearTargetForNote(db, noteId);
}

export function assertNoAmbiguousAlias(db: DatabaseSync, norm: string, ownerNoteId: string, context: string): void {
  const al = links.getAlias(db, norm);
  if (al && al.note_id !== ownerNoteId) {
    throw new ApiError(409, "alias_conflict", `Alias/title conflict (${context}): "${al.display_title ?? norm}" is already assigned to another note.`);
  }
}

/** Ensure a live title's normalized form does not collide with an alias owned by a different note. */
export function assertNoAliasCollisionForLiveTitle(db: DatabaseSync, norm: string, noteId: string): void {
  const al = links.getAlias(db, norm);
  if (al && al.note_id !== noteId) {
    throw new ApiError(409, "alias_conflict", `Title conflicts with an existing alias owned by another note.`);
  }
}

/** On rename: record old title as alias of this note, with explicit conflict checks. */
export function recordRenameAlias(db: DatabaseSync, oldTitle: string, noteId: string): void {
  const norm = normTitle(oldTitle);
  if (!norm) return;
  // If another live note somehow has this normalized title (should not, since oldTitle was this note's title pre-change in tx), guard.
  const live = db.prepare(`SELECT id, title FROM notes WHERE trashed_at IS NULL AND id<>?`).all(noteId) as { id: string; title: string }[];
  for (const n of live) {
    if (normTitle(n.title) === norm) throw new ApiError(409, "alias_conflict", `Cannot create alias: a live note already uses that title.`);
  }
  const al = links.getAlias(db, norm);
  if (al && al.note_id !== noteId) {
    throw new ApiError(409, "alias_conflict", `Cannot preserve old title as alias: that alias is already assigned to another note.`);
  }
  links.upsertAlias(db, norm, noteId, oldTitle.trim());
}

/** If this note takes over a norm as its live title, remove a self-alias; reject foreign alias (checked separately). */
export function dropSelfAliasIfPresent(db: DatabaseSync, norm: string, noteId: string): void {
  const al = links.getAlias(db, norm);
  if (al && al.note_id === noteId) links.deleteAlias(db, norm);
}

export function getNoteLinkData(db: DatabaseSync, noteId: string) {
  return {
    backlinks: links.backlinksTo(db, noteId),
    unresolvedLinks: links.unresolvedForSource(db, noteId),
    outgoingLinks: links.outgoingForSource(db, noteId),
  };
}

export function noteTitleNorms(noteTitle: string, noteId: string, db: DatabaseSync): string[] {
  const norms = new Set<string>([normTitle(noteTitle)]);
  for (const a of links.aliasesPointingTo(db, noteId)) norms.add(a.alias);
  return [...norms].filter(Boolean);
}
