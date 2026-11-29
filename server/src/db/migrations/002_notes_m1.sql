-- M1: extend notes table to the approved M1 shape and add required indexes.
-- Safe to run on M0 DBs (notes_count may be 0). Never rewrite 001.
-- Preserves note_aliases design (unchanged).

ALTER TABLE notes ADD COLUMN slug TEXT NOT NULL DEFAULT '';
ALTER TABLE notes ADD COLUMN language TEXT;
ALTER TABLE notes ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notes ADD COLUMN trashed_at TEXT;
ALTER TABLE notes ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE notes ADD COLUMN word_count INTEGER NOT NULL DEFAULT 0;

-- Backfill: ensure every note has a stable slug and computed-ish word_count/excerpt defaults.
-- (No rows expected in fresh M0; safe no-ops otherwise.)
UPDATE notes
SET slug = lower(
  trim(
    replace(replace(replace(replace(replace(coalesce(title,''),' ','-'),'/','-'),'\','-'),':','-'),'.','-'),
    '-'
  )
)
WHERE slug = '' OR slug IS NULL;

-- Ensure slugs are not empty after normalization
UPDATE notes SET slug = 'note-' || substr(id, 1, 8) WHERE slug = '' OR slug IS NULL;

-- Required indexes (approved). Drop/recreate updated index to match partial spec.
DROP INDEX IF EXISTS ix_notes_updated;
CREATE UNIQUE INDEX IF NOT EXISTS ux_notes_title_live ON notes (lower(title)) WHERE trashed_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_notes_slug_live ON notes (slug) WHERE trashed_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_notes_updated ON notes (updated_at DESC) WHERE trashed_at IS NULL;
