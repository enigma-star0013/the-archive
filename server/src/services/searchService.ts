import type { DatabaseSync } from "node:sqlite";
import { ApiError } from "../lib/http.ts";
import { normalizeSearchText, normalizeWithOrigIndexMap } from "../lib/searchNormalize.ts";
import * as searchRepo from "../repositories/searchRepo.ts";
import type { SearchRow } from "../repositories/searchRepo.ts";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const MAX_QUERY_LEN = 500;
const SNIPPET_MAX = 220;

export interface SearchResult {
  note_id: string;
  title: string;
  snippet: string;
  score: number;
  updated_at: string;
  archived: number;
  pinned: number;
  slug: string;
  language: string | null;
}

export interface SearchResponse {
  query: string;
  results: SearchResult[];
  total: number;
  limit: number;
  offset: number;
}

function clampLimit(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || n < 1) return DEFAULT_LIMIT;
  return Math.min(Math.floor(n), MAX_LIMIT);
}

function clampOffset(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}

function parseArchived(v: unknown): "exclude" | "include" | "only" {
  if (v === "include" || v === "only" || v === "exclude") return v;
  return "exclude";
}

function parsePinnedOnly(v: unknown): boolean {
  return v === "only" || v === true || v === "true" || v === "1";
}

// Tokenize and quote individual terms. Treat terms as implicit AND.
// Never pass raw user-entered FTS operators/syntax through.
function buildSafeMatchExpression(rawQuery: string): string {
  const normalized = normalizeSearchText(rawQuery).trim();
  if (!normalized) throw new ApiError(400, "validation_error", "Search query is required.");
  if (normalized.length > MAX_QUERY_LEN) {
    throw new ApiError(400, "validation_error", "Search query is too long.");
  }
  // Split on whitespace; keep non-empty tokens. Strip characters that are only
  // FTS operators/punctuation when standing alone, but do not allow operator syntax.
  const tokens = normalized
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0)
    // Remove tokens that are purely FTS operator words/symbols.
    .filter((t) => !/^(AND|OR|NOT|NEAR)$/i.test(t))
    .map((t) => t.replace(/^[*:^()]+|[*:^()]+$/g, ""))
    .filter((t) => t.length > 0);

  if (tokens.length === 0) {
    throw new ApiError(400, "invalid_search_query", "Search query does not contain searchable terms.");
  }
  // Quote each term as an FTS5 phrase token; escape internal double quotes.
  return tokens.map((t) => `"${t.replace(/"/g, '""')}"`).join(" ");
}

function findWindow(text: string, tokens: string[]): string {
  const src = text || "";
  if (!src.trim()) return "";
  const lower = src.toLowerCase();
  let best = -1;
  for (const t of tokens) {
    const needle = t.toLowerCase();
    if (!needle) continue;
    // Exact/raw match first (preserves existing behavior).
    let idx = lower.indexOf(needle);
    if (idx < 0) {
      // Normalized match for M5-B (query/index parity) while preserving original snippet text.
      const normNeedle = normalizeSearchText(needle).toLowerCase();
      if (normNeedle) {
        const { norm, origIndex } = normalizeWithOrigIndexMap(src);
        const nidx = norm.toLowerCase().indexOf(normNeedle);
        if (nidx >= 0) idx = origIndex[nidx] ?? -1;
      }
    }
    if (idx >= 0 && (best < 0 || idx < best)) best = idx;
  }
  if (best < 0) {
    const s = src.replace(/\s+/g, " ").trim();
    return s.length <= SNIPPET_MAX ? s : s.slice(0, SNIPPET_MAX - 1).trimEnd() + "…";
  }
  const pad = 70;
  let start = Math.max(0, best - pad);
  let end = Math.min(src.length, best + pad + 60);
  if (start > 0) {
    const ws = src.indexOf(" ", start);
    if (ws > 0 && ws < best) start = ws + 1;
  }
  if (end < src.length) {
    const ws = src.lastIndexOf(" ", end);
    if (ws > best) end = ws;
  }
  let snippet = src.slice(start, end).replace(/\s+/g, " ").trim();
  if (start > 0) snippet = "…" + snippet;
  if (end < src.length) snippet = snippet + "…";
  if (snippet.length > SNIPPET_MAX) snippet = snippet.slice(0, SNIPPET_MAX - 1).trimEnd() + "…";
  return snippet;
}

function snippetForRow(row: SearchRow, tokens: string[]): string {
  // Prefer body window around match; fall back to excerpt/title. Preserve original text.
  const bodySnip = findWindow(row.body || "", tokens);
  if (bodySnip) return bodySnip;
  const ex = (row.excerpt || "").replace(/\s+/g, " ").trim();
  if (ex) return ex.length <= SNIPPET_MAX ? ex : ex.slice(0, SNIPPET_MAX - 1).trimEnd() + "…";
  return (row.title || "").slice(0, SNIPPET_MAX);
}

function rawTokensForSnippet(rawQuery: string): string[] {
  const normalized = normalizeSearchText(rawQuery).trim();
  return normalized.split(/\s+/).map((t) => t.trim()).filter((t) => t.length > 0)
    .filter((t) => !/^(AND|OR|NOT|NEAR)$/i.test(t))
    .map((t) => t.replace(/^[*:^()]+|[*:^()]+$/g, "")).filter((t) => t.length > 0);
}

export function searchNotes(
  db: DatabaseSync,
  params: { q?: unknown; limit?: unknown; offset?: unknown; archived?: unknown; pinned?: unknown; language?: unknown },
): SearchResponse {
  const rawQ = typeof params.q === "string" ? params.q : params.q == null ? "" : String(params.q);
  const query = rawQ.trim();
  if (!query) throw new ApiError(400, "validation_error", "Search query is required.");

  const limit = clampLimit(params.limit);
  const offset = clampOffset(params.offset);
  const archived = parseArchived(params.archived);
  const pinnedOnly = parsePinnedOnly(params.pinned);
  const language = typeof params.language === "string" && params.language.trim() ? params.language.trim() : null;

  const matchExpr = buildSafeMatchExpression(query);
  const tokens = rawTokensForSnippet(query);

  let rows: SearchRow[] = [];
  let total = 0;
  try {
    ({ rows, total } = searchRepo.search(db, matchExpr, { archived, pinnedOnly, language, limit, offset }));
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    if (/fts5|syntax error|malformed match/i.test(msg)) {
      throw new ApiError(400, "invalid_search_query", "Search query could not be processed.");
    }
    throw e;
  }

  return {
    query,
    results: rows.map((r) => ({
      note_id: r.note_id,
      title: r.title,
      snippet: snippetForRow(r, tokens),
      score: r.score,
      updated_at: r.updated_at,
      archived: r.archived,
      pinned: r.pinned,
      slug: r.slug,
      language: r.language,
    })),
    total,
    limit,
    offset,
  };
}
