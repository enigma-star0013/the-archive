-- Package D: media pipeline (cover refs + crash-safe media journal). Forward-only, additive.
ALTER TABLE notes ADD COLUMN cover_media_id TEXT;

CREATE TABLE IF NOT EXISTS media_journal (
  id            TEXT PRIMARY KEY,
  op            TEXT NOT NULL,
  state         TEXT NOT NULL,
  media_id      TEXT,
  sha256        TEXT,
  stage_path    TEXT,
  target_rel_path TEXT,
  note_id       TEXT,
  details       TEXT DEFAULT '',
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_media_journal_state ON media_journal (state, created_at);
CREATE INDEX IF NOT EXISTS ix_media_journal_sha ON media_journal (sha256);
