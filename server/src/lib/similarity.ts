// Constellation 2.0 / M1: deterministic, explainable content-similarity engine.
//
// Design notes:
// - Tokens come from note titles and bodies, normalized for case/punctuation via
//   Unicode-aware splitting. Arabic/Urdu normalization reuses the approved M5-B
//   hook (normalizeSearchText) so no new linguistic transformations are introduced.
// - All tokens are unique per note (set semantics), so repeated words cannot inflate
//   similarity.
// - Similarity is the Szymkiewicz–Simpson overlap coefficient over meaningful token
//   sets: |A ∩ B| / min(|A|, |B|). It is normalized, explainable, and not dominated
//   by note length.
// - Stop words, a minimum token length, a minimum meaningful-token count per note,
//   a minimum number of shared keywords and a minimum score all guard against
//   generic vocabulary producing spurious edges.
// - On larger corpora, tokens that appear in a large fraction of notes are treated
//   as generic and dropped (deterministic given the corpus).
// - No stemming, transliteration, fuzzy matching, embeddings or external services.

import { normalizeSearchText } from "./searchNormalize.ts";

export interface SimilarityConfig {
  /** Version tag persisted with derived state; bump to force a full rebuild. */
  algo: string;
  /** Minimum length in Unicode code points for a token to be considered. */
  minTokenLength: number;
  /** Minimum number of meaningful (non-generic) tokens a note needs to participate. */
  minTokensPerNote: number;
  /** Minimum number of shared meaningful keywords required for an edge. */
  minSharedKeywords: number;
  /** Minimum overlap coefficient (0..1). */
  minScore: number;
  /** Maximum shared keywords persisted for explanation. */
  maxSharedKeywords: number;
  /** Maximum similarity edges kept per note (strongest kept). */
  maxEdgesPerNote: number;
  /** Corpus size below which document-frequency suppression is disabled. */
  minCorpusForDocFrequency: number;
  /** A token appearing in more than this fraction of notes is treated as generic. */
  maxDocFrequencyRatio: number;
  /** Token posting lists longer than this are skipped (bounded candidate generation). */
  maxPostingList: number;
}

/** Stable fingerprint of all score/capacity-affecting config fields. Any change
 *  invalidates persisted derived state and forces a deterministic full rebuild. */
export function similarityConfigFingerprint(config: SimilarityConfig = SIMILARITY_CONFIG): string {
  return JSON.stringify({
    algo: config.algo,
    minTokenLength: config.minTokenLength,
    minTokensPerNote: config.minTokensPerNote,
    minSharedKeywords: config.minSharedKeywords,
    minScore: config.minScore,
    maxSharedKeywords: config.maxSharedKeywords,
    maxEdgesPerNote: config.maxEdgesPerNote,
    minCorpusForDocFrequency: config.minCorpusForDocFrequency,
    maxDocFrequencyRatio: config.maxDocFrequencyRatio,
    maxPostingList: config.maxPostingList,
  });
}

/** Fingerprint of every configuration input that changes the produced token set:
 *  `algo` versions the normalization/tokenizer implementation (stop words and
 *  separators are code constants covered by that version), and `minTokenLength`
 *  filters tokens by length. Add any future tokenizer-affecting field here so
 *  cached note tokens are invalidated by construction. */
export function similarityTokenizerFingerprint(config: SimilarityConfig = SIMILARITY_CONFIG): string {
  return JSON.stringify({
    algo: config.algo,
    minTokenLength: config.minTokenLength,
  });
}

export const SIMILARITY_CONFIG: SimilarityConfig = {
  algo: "shared-token-overlap-v1",
  minTokenLength: 2,
  minTokensPerNote: 3,
  minSharedKeywords: 2,
  minScore: 0.3,
  maxSharedKeywords: 8,
  maxEdgesPerNote: 6,
  minCorpusForDocFrequency: 50,
  maxDocFrequencyRatio: 0.5,
  maxPostingList: 128,
};

// Common English stop words plus common contractions (apostrophes are stripped
// before lookup, so "don't" arrives as "dont").
const STOP_WORDS: ReadonlySet<string> = new Set([
  "a", "about", "above", "after", "again", "against", "all", "also", "am", "an",
  "and", "any", "are", "aren", "arent", "as", "at", "be", "because", "been",
  "before", "being", "below", "between", "both", "but", "by", "can", "cant",
  "cannot", "could", "couldn", "couldnt", "did", "didn", "didnt", "do", "does",
  "doesn", "doesnt", "doing", "don", "dont", "down", "during", "each", "few",
  "for", "from", "further", "had", "hadn", "hadnt", "has", "hasn", "hasnt",
  "have", "haven", "havent", "having", "he", "her", "here", "hers", "herself",
  "him", "himself", "his", "how", "however", "i", "id", "if", "ill", "im", "in",
  "into", "is", "isn", "isnt", "it", "its", "itself", "ive", "just", "let",
  "lets", "like", "me", "might", "more", "most", "much", "must", "mustn",
  "mustnt", "my", "myself", "no", "nor", "not", "now", "of", "off", "on",
  "once", "only", "or", "other", "ought", "our", "ours", "ourselves", "out",
  "over", "own", "same", "shall", "shan", "shant", "she", "should", "shouldn",
  "shouldnt", "since", "so", "some", "such", "than", "that", "thats", "the",
  "their", "theirs", "them", "themselves", "then", "there", "these", "they",
  "theyre", "theyve", "this", "those", "though", "through", "to", "too",
  "under", "until", "up", "upon", "us", "very", "was", "wasn", "wasnt", "we",
  "were", "weren", "werent", "weve", "what", "whats", "when", "where", "which",
  "while", "who", "whom", "whos", "why", "will", "with", "won", "wont",
  "would", "wouldn", "wouldnt", "you", "youll", "your", "youre", "yours",
  "yourself", "yourselves", "youve",
]);

const TOKEN_SEPARATOR = /[^\p{L}\p{N}\p{M}]+/u;

export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function codePointLength(value: string): number {
  let n = 0;
  for (const _ of value) n += 1;
  return n;
}

/**
 * Produce the deterministic, sorted, unique set of meaningful tokens for a note.
 * Title and body are analyzed identically.
 */
export function tokenizeNoteContent(
  title: string,
  body: string,
  config: SimilarityConfig = SIMILARITY_CONFIG,
): string[] {
  const unique = new Set<string>();
  for (const chunk of [title, body]) {
    if (!chunk) continue;
    // Approved Arabic/Urdu normalization only (no blanket NFKC, no stemming).
    const prepared = normalizeSearchText(String(chunk)).replace(/['\u2019]/g, "").toLowerCase();
    for (const raw of prepared.split(TOKEN_SEPARATOR)) {
      const token = raw.trim();
      if (!token) continue;
      if (codePointLength(token) < config.minTokenLength) continue;
      if (STOP_WORDS.has(token)) continue;
      unique.add(token);
    }
  }
  return Array.from(unique).sort(compareStrings);
}

/**
 * Tokens appearing in more than `maxDocFrequencyRatio` of the corpus are generic.
 * Disabled for small corpora so early archives keep their natural vocabulary.
 */
export function findGenericTokens(
  tokenSets: ReadonlyMap<string, readonly string[]>,
  config: SimilarityConfig = SIMILARITY_CONFIG,
): Set<string> {
  const generic = new Set<string>();
  if (tokenSets.size < config.minCorpusForDocFrequency) return generic;
  const docFrequency = new Map<string, number>();
  for (const tokens of tokenSets.values()) {
    for (const token of tokens) docFrequency.set(token, (docFrequency.get(token) ?? 0) + 1);
  }
  const cutoff = Math.max(1, Math.floor(tokenSets.size * config.maxDocFrequencyRatio));
  for (const [token, count] of docFrequency) {
    if (count > cutoff) generic.add(token);
  }
  return generic;
}

export interface SimilarityNote {
  id: string;
  tokens: readonly string[];
}

export interface SimilarityPair {
  aId: string;
  bId: string;
  score: number;
  sharedKeywords: string[];
}

/**
 * Deterministic global edge-cap selection (Constellation 2.0 / M1.1).
 *
 * 1. Consider the complete qualifying candidate set.
 * 2. Sort by descending score, then canonical endpoint IDs (aId asc, bId asc).
 * 3. Accept an edge only if both endpoints currently have fewer than
 *    `maxEdgesPerNote` accepted similarity edges.
 * 4. Continue until all candidates have been considered.
 *
 * This is applied to the full undirected similarity graph so every note's final
 * degree is <= maxEdgesPerNote, regardless of insertion order or refresh mode.
 */
export function selectEdgesUnderCap(
  pairs: readonly SimilarityPair[],
  maxEdgesPerNote: number,
): SimilarityPair[] {
  if (maxEdgesPerNote <= 0) return [];
  const sorted = [...pairs].sort(
    (x, y) =>
      y.score - x.score ||
      compareStrings(x.aId, y.aId) ||
      compareStrings(x.bId, y.bId),
  );
  const degree = new Map<string, number>();
  const accepted: SimilarityPair[] = [];
  for (const pair of sorted) {
    const da = degree.get(pair.aId) ?? 0;
    const db = degree.get(pair.bId) ?? 0;
    if (da >= maxEdgesPerNote || db >= maxEdgesPerNote) continue;
    accepted.push(pair);
    degree.set(pair.aId, da + 1);
    degree.set(pair.bId, db + 1);
  }
  accepted.sort((x, y) => compareStrings(x.aId, y.aId) || compareStrings(x.bId, y.bId));
  return accepted;
}

/**
 * Compute similarity pairs via an inverted token index (candidate generation rather
 * than unrestricted pairwise comparison).
 *
 * `opts.onlyFor` restricts emitted pairs to those with at least one endpoint in the
 * given set; this powers incremental refresh after a note changes. Candidate counts
 * are still computed against the whole corpus, so results match a full rebuild.
 */
export function computeSimilarityPairs(
  notes: readonly SimilarityNote[],
  config: SimilarityConfig = SIMILARITY_CONFIG,
  opts: { onlyFor?: ReadonlySet<string> } = {},
): SimilarityPair[] {
  if (notes.length < 2) return [];

  const tokenMap = new Map<string, readonly string[]>();
  for (const note of notes) tokenMap.set(note.id, note.tokens);
  const generic = findGenericTokens(tokenMap, config);

  const effective = new Map<string, string[]>();
  const postings = new Map<string, string[]>();
  for (const note of notes) {
    const kept = note.tokens.filter((t) => !generic.has(t)).sort(compareStrings);
    effective.set(note.id, kept);
    for (const token of kept) {
      const list = postings.get(token);
      if (list) list.push(note.id);
      else postings.set(token, [note.id]);
    }
  }

  const onlyFor = opts.onlyFor;
  const sharedCounts = new Map<string, number>();
  for (const list of postings.values()) {
    if (list.length < 2) continue;
    if (list.length > config.maxPostingList) continue;
    const interested = onlyFor ? list.filter((id) => onlyFor.has(id)) : list;
    if (interested.length === 0) continue;
    for (const a of interested) {
      for (const b of list) {
        if (a === b) continue;
        // When both endpoints are in the incremental set, count the pair once.
        if (onlyFor && onlyFor.has(b) && a > b) continue;
        const key = a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
        sharedCounts.set(key, (sharedCounts.get(key) ?? 0) + 1);
      }
    }
  }

  const pairs: SimilarityPair[] = [];
  for (const [key, sharedCount] of sharedCounts) {
    if (sharedCount < config.minSharedKeywords) continue;
    const [aId, bId] = key.split("\u0000");
    if (!aId || !bId) continue;
    const aTokens = effective.get(aId);
    const bTokens = effective.get(bId);
    if (!aTokens || !bTokens) continue;
    if (aTokens.length < config.minTokensPerNote) continue;
    if (bTokens.length < config.minTokensPerNote) continue;
    const bSet = new Set(bTokens);
    const shared = aTokens.filter((t) => bSet.has(t)).sort(compareStrings);
    if (shared.length < config.minSharedKeywords) continue;
    const denom = Math.min(aTokens.length, bTokens.length);
    if (denom <= 0) continue;
    const score = Math.round((shared.length / denom) * 10000) / 10000;
    if (score < config.minScore) continue;
    pairs.push({
      aId,
      bId,
      score,
      sharedKeywords: shared.slice(0, config.maxSharedKeywords),
    });
  }

  pairs.sort((x, y) => compareStrings(x.aId, y.aId) || compareStrings(x.bId, y.bId));
  return pairs;
}
