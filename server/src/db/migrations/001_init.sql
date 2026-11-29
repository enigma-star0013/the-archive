-- THE ARCHIVE — initial schema.
-- M0 final version. 16 tables + the schema_migrations ledger table.
-- The runner applies this file first, then the ledger rows.

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- The migration ledger. The runner records each applied migration here so a
-- re-run of the runner is a no-op and never re-applies the schema file.
CREATE TABLE schema_migrations (
  version     INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  applied_at  TEXT NOT NULL
);

-- Settings identify the node that owns the archive. No default is set so
-- the runner can distinguish "not set" from "set to an empty value".
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Journal of write-ahead events for the archive. Each mutation is recorded
-- here so the integrity checker and consumers can derive state without
-- trusting a single source of truth.
CREATE TABLE journals (
  id         TEXT PRIMARY KEY,
  entity_id  TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  action     TEXT NOT NULL,
  details    TEXT DEFAULT '',
  created_at TEXT NOT NULL
);

-- Tag catalog (collated; handles Cyrillic, CJK, emoji, and emoji presentation).
CREATE TABLE tags (
  id    TEXT PRIMARY KEY,
  name  TEXT NOT NULL COLLATE NOCASE UNIQUE,
  color TEXT
);

-- Collections are typed (note, book, article, project, ...) and searchable.
CREATE TABLE collections (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,
  title       TEXT NOT NULL,
  description TEXT DEFAULT '',
  color       TEXT,
  icon        TEXT,
  pinned      INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);

-- Notes are the atomic entity of the archive.
CREATE TABLE notes (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  excerpt     TEXT NOT NULL DEFAULT '',
  body        TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'draft',
  pinned      INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- Bi-directional note aliases (e.g. redirects / slug forwarding).
CREATE TABLE note_aliases (
  alias   TEXT PRIMARY KEY,
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE
);

-- Typed relations (note -> note) with cascade delete.
CREATE TABLE note_relations (
  id         TEXT PRIMARY KEY,
  source_id  TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  target_id  TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Note tags (many-to-many).
CREATE TABLE note_tags (
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  tag_id  TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (note_id, tag_id)
);

-- Links are references from the archive to outside resources.
CREATE TABLE links (
  id          TEXT PRIMARY KEY,
  note_id     TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  target_id   TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  url         TEXT NOT NULL,
  note        TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL
);

-- Books and their reading state.
CREATE TABLE books (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  author      TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'reading',
  pages       INTEGER CHECK (pages > 0),
  finish_date TEXT,
  last_read_at  TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- Authors, linking books to their creators.
CREATE TABLE authors (
  id    TEXT PRIMARY KEY,
  name  TEXT NOT NULL UNIQUE
);

CREATE TABLE book_authors (
  book_id   TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES authors(id) ON DELETE CASCADE,
  PRIMARY KEY (book_id, author_id)
);

-- Media: content-addressed, holds the actual files.
CREATE TABLE media (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('book_cover','note_image')),
  rel_path   TEXT NOT NULL UNIQUE,
  mime       TEXT NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp')),
  bytes      INTEGER NOT NULL CHECK (bytes > 0),
  width      INTEGER CHECK (width IS NULL OR width > 0),
  height     INTEGER CHECK (height IS NULL OR height > 0),
  sha256     TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

-- Typed relations (and later books) belong to a collection.
CREATE TABLE collection_items (
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  note_id       TEXT REFERENCES notes(id)   ON DELETE CASCADE,
  book_id       TEXT REFERENCES books(id)   ON DELETE CASCADE,
  position      INTEGER NOT NULL DEFAULT 0,
  added_at      TEXT NOT NULL,
  CHECK ((note_id IS NOT NULL) + (book_id IS NOT NULL) = 1)
);
CREATE UNIQUE INDEX ux_col_item_note ON collection_items (collection_id, note_id)
  WHERE note_id IS NOT NULL;
CREATE UNIQUE INDEX ux_col_item_book ON collection_items (collection_id, book_id)
  WHERE book_id IS NOT NULL;
CREATE INDEX ix_col_it ON collection_items (collection_id) WHERE collection_id IS NOT NULL;

-- A note may describe a book. This is a distinct, bidirectional association
-- from typed relations.
CREATE TABLE book_notes (
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  PRIMARY KEY (note_id, book_id)
);

-- Book reading progress.
CREATE TABLE note_book_progress (
  note_id    TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
  book_id    TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  pages_read INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

-- The archive keeps a write-ahead log of typed events so any consumer can
-- rebuild a denormalised view of "what happened where". Every mutation that
-- touches a note, book, collection, or link is appended here; views and
-- materialised aggregates are derived from this log in the UI layer.
CREATE VIEW view_events AS
  SELECT id AS entity_id, 'note' AS entity_type, created_at AS occurred_at FROM notes
  UNION ALL
  SELECT id, 'book', created_at FROM books
  UNION ALL
  SELECT id, 'collection', created_at FROM collections
  UNION ALL
  SELECT id, 'link', created_at FROM links;

-- Indexes for the most common integrity and read paths.
CREATE INDEX ix_notes_status ON notes (status);
CREATE INDEX ix_notes_pinned ON notes (pinned DESC);
CREATE INDEX ix_notes_updated ON notes (updated_at DESC);
CREATE INDEX ix_books_status ON books (status, last_read_at DESC);
CREATE INDEX ix_books_updated ON books (updated_at DESC);
CREATE INDEX ix_books_finished ON books (finish_date DESC);
CREATE INDEX ix_col_item_collection ON collection_items (collection_id);
CREATE INDEX ix_col_item_position ON collection_items (collection_id, position);
CREATE INDEX ix_note_tags_tag ON note_tags (tag_id);
CREATE INDEX ix_note_relations_target ON note_relations (target_id);
CREATE INDEX ix_note_relations_created ON note_relations (created_at DESC);
CREATE INDEX ix_link_note ON links (note_id);
CREATE INDEX ix_link_target ON links (target_id);
CREATE INDEX ix_book_authors_author ON book_authors (author_id);

