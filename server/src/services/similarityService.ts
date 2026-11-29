// Constellation 2.0 / M1: materializes content-similarity edges.
//
// Refresh strategy:
// - Every live note stores its token set plus a content fingerprint derived from
//   the tokenizer fingerprint and the note text. Only notes whose fingerprint
//   changed (new, edited, restored) are re-tokenized; unchanged notes reuse their
//   stored tokens. A tokenizer configuration change re-tokenizes every live note
//   explicitly (see tokenizerChanged below), not incidentally via fingerprints.
// - Tokenization is incremental, but pair generation and the deterministic global
//   per-note cap always run over the complete live-note token set. Materializing a
//   refresh therefore costs O(P log P) in qualifying candidate pairs regardless of
//   how many notes changed; the no-op path performs no pair work and no writes.
// - A full, deterministic rebuild happens when the algorithm/tokenizer or any
//   score/capacity config field changes, or when the corpus-wide generic-token
//   set changes.
// - Trashed/deleted notes lose their state and incident edges immediately; edges
//   are additionally filtered to live notes at read time.
// - All writes happen inside one transaction.

import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { withTx } from "../lib/http.ts";
import {
  SIMILARITY_CONFIG,
  compareStrings,
  computeSimilarityPairs,
  findGenericTokens,
  selectEdgesUnderCap,
  similarityConfigFingerprint,
  similarityTokenizerFingerprint,
  tokenizeNoteContent,
  type SimilarityConfig,
  type SimilarityNote,
  type SimilarityPair,
} from "../lib/similarity.ts";

const META_ALGO = "algo";
const META_GENERIC = "generic_tokens";
const META_CONFIG = "config_fingerprint";
const META_TOKENIZER = "tokenizer_fingerprint";

interface LiveNoteRow {
  id: string;
  title: string;
  body: string;
}

interface StateRow {
  note_id: string;
  fingerprint: string;
  tokens_json: string;
}

export interface SimilarityRefreshResult {
  refreshed: boolean;
  mode: "none" | "incremental" | "full";
  staleNotes: number;
  removedNotes: number;
  edges: number;
}

function sha256(input: string): string {
  return crypto.createHash("sha256").update(input, "utf8").digest("hex");
}

function contentFingerprint(config: SimilarityConfig, title: string, body: string): string {
  // Tokenizer-configuration sensitive: a tokenizer change invalidates every
  // stored token list, not only notes whose text changed.
  return sha256(`${similarityTokenizerFingerprint(config)}\u0000${title}\u0000${body}`);
}

function safeTokens(raw: string | undefined | null): string[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    const out: string[] = [];
    for (const value of parsed) if (typeof value === "string") out.push(value);
    return out.sort(compareStrings);
  } catch {
    return null;
  }
}

function readMeta(db: DatabaseSync, key: string): string | null {
  const row = db.prepare(`SELECT value FROM similarity_meta WHERE key=?`).get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

function writeMeta(db: DatabaseSync, key: string, value: string): void {
  db.prepare(`INSERT INTO similarity_meta (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value`).run(key, value);
}

function countEdges(db: DatabaseSync): number {
  const row = db.prepare(`SELECT COUNT(*) AS n FROM note_similarity_edges`).get() as { n: number } | undefined;
  return Number(row?.n ?? 0);
}

function upsertState(db: DatabaseSync, noteId: string, fingerprint: string, tokens: string[], now: string): void {
  db.prepare(`INSERT INTO note_similarity_state (note_id, fingerprint, tokens_json, token_count, computed_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(note_id) DO UPDATE SET
      fingerprint=excluded.fingerprint,
      tokens_json=excluded.tokens_json,
      token_count=excluded.token_count,
      computed_at=excluded.computed_at`)
    .run(noteId, fingerprint, JSON.stringify(tokens), tokens.length, now);
}

function insertPairs(db: DatabaseSync, pairs: readonly SimilarityPair[], algo: string, now: string): void {
  const stmt = db.prepare(`INSERT INTO note_similarity_edges (a_id, b_id, score, shared_keywords, algo, computed_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(a_id, b_id) DO UPDATE SET
      score=excluded.score,
      shared_keywords=excluded.shared_keywords,
      algo=excluded.algo,
      computed_at=excluded.computed_at`);
  for (const pair of pairs) {
    stmt.run(pair.aId, pair.bId, pair.score, JSON.stringify(pair.sharedKeywords), algo, now);
  }
}

function replaceAllEdges(db: DatabaseSync, pairs: readonly SimilarityPair[], algo: string, now: string): void {
  db.exec(`DELETE FROM note_similarity_edges`);
  insertPairs(db, pairs, algo, now);
}

function syncEdges(db: DatabaseSync, desired: readonly SimilarityPair[], algo: string, now: string): void {
  const desiredKeys = new Set<string>();
  for (const pair of desired) desiredKeys.add(`${pair.aId}\u0000${pair.bId}`);

  const existing = db.prepare(`SELECT a_id, b_id, score, shared_keywords, algo FROM note_similarity_edges`)
    .all() as unknown as Array<{ a_id: string; b_id: string; score: number; shared_keywords: string; algo: string }>;
  const del = db.prepare(`DELETE FROM note_similarity_edges WHERE a_id=? AND b_id=?`);
  for (const row of existing) {
    if (!desiredKeys.has(`${row.a_id}\u0000${row.b_id}`)) del.run(row.a_id, row.b_id);
  }
  // Upsert all desired edges; ON CONFLICT keeps writes idempotent and updates
  // score/keywords/algo when a retained edge changes.
  insertPairs(db, desired, algo, now);
}

/**
 * Ensure materialized similarity edges match the current live notes.
 * Cheap when nothing changed (no tokenization, no writes).
 *
 * Correctness (M1.1): the per-note cap is enforced on the final undirected
 * similarity graph via a deterministic global selection (score desc, then
 * canonical endpoint IDs). Both endpoints are considered for every accepted edge.
 * Tokenization is incremental; pair generation and cap selection run over the
 * full live-note token set when a refresh is needed so stale edges cannot survive
 * posting-list/cap boundary changes.
 */
export function ensureSimilarityFresh(
  db: DatabaseSync,
  config: SimilarityConfig = SIMILARITY_CONFIG,
): SimilarityRefreshResult {
  const live = db.prepare(`SELECT id, title, body FROM notes WHERE trashed_at IS NULL ORDER BY id ASC`)
    .all() as unknown as LiveNoteRow[];
  const states = db.prepare(`SELECT note_id, fingerprint, tokens_json FROM note_similarity_state`)
    .all() as unknown as StateRow[];

  const stateMap = new Map<string, StateRow>();
  for (const state of states) stateMap.set(state.note_id, state);
  const liveIds = new Set<string>(live.map((note) => note.id));

  // Explicit guarantee: when tokenizer inputs change, never reuse cached tokens,
  // even if a per-note content fingerprint would still match. This keeps the
  // full-rebuild path correct on its own terms rather than relying on the config
  // fingerprint to happen to differ.
  const tokenizerFp = similarityTokenizerFingerprint(config);
  const tokenizerChanged = readMeta(db, META_TOKENIZER) !== tokenizerFp;

  const tokensById = new Map<string, string[]>();
  const stale: Array<{ id: string; fingerprint: string; tokens: string[] }> = [];
  for (const note of live) {
    const fingerprint = contentFingerprint(config, note.title, note.body);
    const state = stateMap.get(note.id);
    let tokens: string[] | null = null;
    if (!tokenizerChanged && state && state.fingerprint === fingerprint) tokens = safeTokens(state.tokens_json);
    if (!tokens) {
      tokens = tokenizeNoteContent(note.title, note.body, config);
      stale.push({ id: note.id, fingerprint, tokens });
    }
    tokensById.set(note.id, tokens);
  }

  const removedIds: string[] = [];
  for (const state of states) if (!liveIds.has(state.note_id)) removedIds.push(state.note_id);

  const genericNow = findGenericTokens(tokensById, config);
  const genericJson = JSON.stringify(Array.from(genericNow).sort(compareStrings));
  const configFp = similarityConfigFingerprint(config);
  const storedAlgo = readMeta(db, META_ALGO);
  const storedGeneric = readMeta(db, META_GENERIC);
  const storedConfig = readMeta(db, META_CONFIG);
  const full =
    storedAlgo !== config.algo ||
    storedConfig !== configFp ||
    tokenizerChanged ||
    storedGeneric === null ||
    storedGeneric !== genericJson;

  if (!full && stale.length === 0 && removedIds.length === 0) {
    // Defensive invariant: edges may only touch live notes.
    const dangling = db.prepare(`SELECT COUNT(*) AS n FROM note_similarity_edges
      WHERE a_id NOT IN (SELECT id FROM notes WHERE trashed_at IS NULL)
         OR b_id NOT IN (SELECT id FROM notes WHERE trashed_at IS NULL)`).get() as { n: number } | undefined;
    if (Number(dangling?.n ?? 0) === 0) {
      return {
        refreshed: false,
        mode: "none",
        staleNotes: 0,
        removedNotes: 0,
        edges: countEdges(db),
      };
    }
  }

  const notes: SimilarityNote[] = live.map((note) => ({ id: note.id, tokens: tokensById.get(note.id) ?? [] }));

  return withTx(db, () => {
    const now = new Date().toISOString();

    // Defensive: never keep edges that touch a non-live note.
    db.exec(`DELETE FROM note_similarity_edges
      WHERE a_id NOT IN (SELECT id FROM notes WHERE trashed_at IS NULL)
         OR b_id NOT IN (SELECT id FROM notes WHERE trashed_at IS NULL)`);

    if (full) {
      db.exec(`DELETE FROM note_similarity_state`);
      for (const note of live) {
        const tokens = tokensById.get(note.id) ?? [];
        upsertState(db, note.id, contentFingerprint(config, note.title, note.body), tokens, now);
      }
    } else {
      const dropState = db.prepare(`DELETE FROM note_similarity_state WHERE note_id=?`);
      for (const noteId of removedIds) dropState.run(noteId);
      for (const entry of stale) upsertState(db, entry.id, entry.fingerprint, entry.tokens, now);
    }

    // Compute the complete qualifying pair set from current live-note tokens and
    // apply the deterministic global per-note cap. This guarantees every retained
    // edge is valid for both endpoints and no note exceeds maxEdgesPerNote, even
    // when incremental tokenization or posting-list boundaries change.
    const allPairs = computeSimilarityPairs(notes, config);
    const capped = selectEdgesUnderCap(allPairs, config.maxEdgesPerNote);
    if (full) replaceAllEdges(db, capped, config.algo, now);
    else syncEdges(db, capped, config.algo, now);

    writeMeta(db, META_ALGO, config.algo);
    writeMeta(db, META_GENERIC, genericJson);
    writeMeta(db, META_CONFIG, configFp);
    writeMeta(db, META_TOKENIZER, tokenizerFp);

    return {
      refreshed: true,
      mode: full ? ("full" as const) : ("incremental" as const),
      staleNotes: stale.length,
      removedNotes: removedIds.length,
      edges: countEdges(db),
    };
  });
}
