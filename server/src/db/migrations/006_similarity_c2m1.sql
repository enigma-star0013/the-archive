-- Constellation 2.0 / M1: content-based similarity relationships.
-- Derived, rebuildable data only. No existing table is altered and explicit
-- relationships (note_links, note_relations, book_notes) are untouched.

-- Per-note tokenization state. fingerprint = hash(algo + title + body) so a
-- title/body change (or tokenizer version bump) invalidates only that note.
CREATE TABLE IF NOT EXISTS note_similarity_state (
  note_id     TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
  fingerprint TEXT NOT NULL,
  tokens_json TEXT NOT NULL,
  token_count INTEGER NOT NULL DEFAULT 0,
  computed_at TEXT NOT NULL
);

-- Undirected content-similarity edges between two live notes.
-- a_id < b_id guarantees a single stable row per unordered pair (no duplicates,
-- no self-links). Identity = ('similarity:' || a_id || ':' || b_id).
CREATE TABLE IF NOT EXISTS note_similarity_edges (
  a_id            TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  b_id            TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  score           REAL NOT NULL CHECK (score >= 0 AND score <= 1),
  shared_keywords TEXT NOT NULL DEFAULT '[]',
  algo            TEXT NOT NULL,
  computed_at     TEXT NOT NULL,
  PRIMARY KEY (a_id, b_id),
  CHECK (a_id < b_id)
);

CREATE INDEX IF NOT EXISTS ix_note_similarity_edges_b ON note_similarity_edges (b_id);
CREATE INDEX IF NOT EXISTS ix_note_similarity_edges_score ON note_similarity_edges (score DESC);

-- Refresh bookkeeping (generic-token set / algorithm version) so a corpus-wide
-- suppression change can trigger a full, deterministic rebuild.
CREATE TABLE IF NOT EXISTS similarity_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
