// M0/M1: shared TypeScript types consumed by server and web (where imported).
// Node 26 runs this file directly via type stripping, so it must remain
// erasableSyntaxOnly-compatible (no enums, no namespaces, no parameter
// properties, no decorators).

export type EntityType = "note" | "book" | "collection";

export type NoteStatus = "want" | "reading" | "finished" | "abandoned";

export type ConnectionKind =
  | "wikilink"
  | "relation"
  | "book_note";

export type RelationKind =
  | "references"
  | "extends"
  | "contradicts"
  | "supports"
  | "questions"
  | "inspired_by"
  | "part_of";

export type EditionSlot = "discovery" | "resurfaced" | "related";

export type EditionKind = "discovery" | "resurfaced";

export interface Link {
  id: number;
  sourceId: string;
  targetKey: string;
  targetId: string | null;
  heading: string | null;
  label: string;
  ordinal: number;
}

export interface NoteRelation {
  id: number;
  sourceId: string;
  targetId: string;
  relation: RelationKind;
  note: string;
  createdAt: string;
}

export interface BookNote {
  bookId: string;
  noteId: string;
  createdAt: string;
}

// M1-aligned note shape (matches actual DB/API: SELECT n.* from notes table).
// Integer-backed SQLite fields (pinned/archived/version/word_count) are numbers.
export interface Note {
  id: string;
  title: string;
  slug: string;
  excerpt: string;
  body: string;
  status: string;
  pinned: 0 | 1;
  archived: 0 | 1;
  trashed_at: string | null;
  version: number;
  word_count: number;
  language: string | null;
  created_at: string;
  updated_at: string;
}

export interface Tag {
  id: string;
  name: string;
  slug: string;
  created_at: string;
}

export interface Collection {
  id: string;
  name: string;
  slug: string;
  description: string;
  accent: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface Book extends Note {
  subtitle: string;
  isbn13: string | null;
  publisher: string | null;
  published_year: number | null;
  page_count: number | null;
  description: string;
  cover_media_id: string | null;
  status: NoteStatus;
  progress_percent: number;
  current_page: number | null;
  started_at: string | null;
  finished_at: string | null;
  last_read_at: string | null;
  authors: { id: string; name: string; sort_name: string | null }[];
}

export interface Media {
  id: string;
  kind: "book_cover" | "note_image";
  rel_path: string;
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  sha256: string;
  created_at: string;
}

export interface ViewEvent {
  id: string;
  entity_type: EntityType;
  entity_id: string;
  viewed_at: string;
}

export interface ReadingUpdate {
  id: number;
  bookId: string;
  percent: number;
  page: number | null;
  note: string;
  recorded_at: string;
}

export interface EditionItem {
  day: string;
  slot: EditionKind;
  position: number;
  note_id: string;
  label: string | null;
  reason: string;
  score: number;
  dismissed_at: string | null;
  created_at: string;
}

export interface Milestone {
  key: string;
  achieved_at: string;
  value: number;
  meta: Record<string, unknown>;
}

export interface SearchHit {
  entity_type: "note" | "book" | "collection";
  entity_id: string;
  title: string;
  snippet: string;
  score: number;
  type: string;
}

export interface CountMap {
  [k: string]: number;
}

export interface Counts {
  live_notes: number;
  total_notes: number;
  trashed_notes: number;
  tags: number;
  collections: number;
  books: number;
  finished_books: number;
  total_views: number;
  words_written: number;
}

export interface Health {
  service: "the-archive";
  node: string;
  sqlite: string;
  schema: number;
  backup: { ok: boolean | null; zipped: number; status?: string };
}

export interface IntegrityReport {
  ok: boolean;
  checks: {
    schemaVersion: boolean;
    foreignKeys: boolean;
    orphan_media: boolean;
    missing_media: boolean;
    links_target_cascade: boolean;
    relations_target_cascade: boolean;
    view_events_type: boolean;
    journals: boolean;
  };
  summary: string;
}

export interface BackupResult {
  backup: string;
  db: { path: string; rows: number; bytes: number };
  media: { copied: number; verified: number; bytes: number };
  verified: boolean;
  error: string | null;
}

// Migration scaffolding (M0 step 2)
export interface Migration {
  version: number;
  name: string;
}

export interface MediaOp {
  id: string;
  state: "staging" | "moving" | "committed";
}
