-- M3: App-managed FTS5 table with internal content storage (not contentless).
-- Synchronization is handled by the application via parameterized DELETE+INSERT.

CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
  note_id UNINDEXED,
  title,
  body,
  tokenize = 'unicode61'
);
