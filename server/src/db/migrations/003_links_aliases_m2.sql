-- M2: wikilinks/backlinks resolution + alias display key. Forward-only. Preserves 001/002.
-- note_aliases.alias becomes the normalized (case-insensitive) key; display_title keeps original text.

ALTER TABLE note_aliases ADD COLUMN display_title TEXT;

CREATE TABLE IF NOT EXISTS note_links (
  source_id   TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  occurrence  INTEGER NOT NULL,
  raw_target  TEXT NOT NULL,
  target_norm TEXT NOT NULL,
  target_note_id TEXT REFERENCES notes(id) ON DELETE SET NULL,
  PRIMARY KEY (source_id, occurrence)
);

CREATE INDEX IF NOT EXISTS ix_note_links_target_norm ON note_links(target_norm);
CREATE INDEX IF NOT EXISTS ix_note_links_target_note ON note_links(target_note_id);
CREATE INDEX IF NOT EXISTS ix_note_links_source ON note_links(source_id);
CREATE INDEX IF NOT EXISTS ix_note_aliases_note ON note_aliases(note_id);
