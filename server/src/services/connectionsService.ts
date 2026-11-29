import type { DatabaseSync } from "node:sqlite";
import { ApiError } from "../lib/http.ts";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

type EdgeType = "wikilink" | "typed" | "book_note";

export interface ConnectionNodeRef {
  kind: "note" | "book" | "unresolved";
  id: string | null;
  unresolved?: boolean;
  title?: string | null;
  slug?: string | null;
  rawTarget?: string | null;
  targetNorm?: string | null;
}
export interface ConnectionItem {
  rowId: string;
  type: EdgeType;
  direction?: "outgoing" | "incoming";
  relationKind?: string | null;
  from: ConnectionNodeRef;
  to: ConnectionNodeRef;
  sourceRow: { table: string; sourceId: string; occurrence?: number; relationId?: string; noteId?: string; bookId?: string };
  createdAt: string | null;
}
export interface ConnectionsResponse {
  items: ConnectionItem[];
  pageInfo: { limit: number; hasMore: boolean; nextCursor: string | null };
  total: number;
  filters: Record<string, any>;
}

function clampLimit(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || n < 1) return DEFAULT_LIMIT;
  return Math.min(Math.floor(n), MAX_LIMIT);
}
function enc(obj: any): string { return Buffer.from(JSON.stringify(obj), "utf8").toString("base64url"); }
function dec(s: string): any {
  try { return JSON.parse(Buffer.from(String(s), "base64url").toString("utf8")); } catch { throw new ApiError(400, "invalid_cursor", "Cursor is invalid."); }
}
function parseType(v: unknown): EdgeType | "all" { return (v === "wikilink" || v === "typed" || v === "book_note" || v === "all") ? v : "all"; }
function parseOrder(v: unknown): "asc" | "desc" { return v === "desc" ? "desc" : "asc"; }
function parseSort(v: unknown): "row_id" | "created_at" { return v === "created_at" ? "created_at" : "row_id"; }
function parseDirection(v: unknown): "outgoing" | "incoming" | "both" { return v === "incoming" ? "incoming" : v === "both" ? "both" : "outgoing"; }

function noteRef(id: string | null, title: string | null, slug: string | null): ConnectionNodeRef {
  return { kind: "note", id, title, slug };
}

function mapRow(r: any, noteIdFilter: string | undefined, direction: "outgoing"|"incoming"|"both"): ConnectionItem {
  const type = r.edge_type as EdgeType;
  const from = noteRef(r.source_id, r.source_title, r.source_slug);
  let to: ConnectionNodeRef;
  if (type === "book_note") {
    to = { kind: "book", id: r.target_book_id, title: r.target_book_title };
  } else if (Number(r.unresolved) === 1) {
    to = { kind: "unresolved", id: null, unresolved: true, rawTarget: r.raw_target, targetNorm: r.target_norm, title: r.target_title };
  } else {
    to = noteRef(r.target_id, r.target_title, r.target_slug);
  }
  let dir: "outgoing"|"incoming"|undefined;
  if (type !== "book_note" && noteIdFilter) {
    if (direction === "incoming") dir = "incoming";
    else if (direction === "both") dir = (r.source_id === noteIdFilter ? "outgoing" : "incoming");
    else dir = "outgoing";
  } else if (type !== "book_note") dir = "outgoing";
  const sourceRow: ConnectionItem["sourceRow"] = type === "wikilink"
    ? { table: "note_links", sourceId: r.source_id, occurrence: Number(r.occurrence) }
    : type === "typed"
      ? { table: "note_relations", sourceId: r.source_id, relationId: String(r.relation_id) }
      : { table: "book_notes", sourceId: r.source_id, noteId: r.source_id, bookId: String(r.target_book_id) };
  return { rowId: String(r.row_id), type, direction: dir, relationKind: r.relation_kind ?? null, from, to, sourceRow, createdAt: r.created_at ?? null };
}

// Unified projection: columns in fixed order for UNION.
const SELECT = `
  SELECT * FROM (
    SELECT
      'wikilink' AS edge_type,
      ('note_link:' || l.source_id || ':' || l.occurrence) AS row_id,
      COALESCE(s.updated_at,'') AS sort_created,
      NULL AS created_at,
      l.source_id AS source_id, s.title AS source_title, s.slug AS source_slug,
      NULL AS relation_id, NULL AS relation_kind,
      CASE WHEN t.id IS NOT NULL AND t.trashed_at IS NULL THEN t.id ELSE NULL END AS target_id,
      t.title AS target_title, t.slug AS target_slug,
      l.raw_target, l.target_norm, l.occurrence,
      CASE WHEN t.id IS NOT NULL AND t.trashed_at IS NULL THEN 0 ELSE 1 END AS unresolved,
      NULL AS target_book_id, NULL AS target_book_title
    FROM note_links l
    JOIN notes s ON s.id = l.source_id
    LEFT JOIN notes t ON t.id = l.target_note_id
    __WIKILINK_WHERE__
    UNION ALL
    SELECT
      'typed' AS edge_type,
      ('note_relation:' || r.id) AS row_id,
      COALESCE(r.created_at,'') AS sort_created,
      r.created_at AS created_at,
      r.source_id AS source_id, s.title AS source_title, s.slug AS source_slug,
      r.id AS relation_id, r.kind AS relation_kind,
      CASE WHEN t.id IS NOT NULL AND t.trashed_at IS NULL THEN t.id ELSE NULL END AS target_id,
      t.title AS target_title, t.slug AS target_slug,
      NULL AS raw_target, NULL AS target_norm, NULL AS occurrence,
      CASE WHEN t.id IS NOT NULL AND t.trashed_at IS NULL THEN 0 ELSE 1 END AS unresolved,
      NULL AS target_book_id, NULL AS target_book_title
    FROM note_relations r
    JOIN notes s ON s.id = r.source_id
    LEFT JOIN notes t ON t.id = r.target_id
    __TYPED_WHERE__
    UNION ALL
    SELECT
      'book_note' AS edge_type,
      ('book_note:' || bn.note_id || ':' || bn.book_id) AS row_id,
      COALESCE(s.updated_at,'') AS sort_created,
      NULL AS created_at,
      bn.note_id AS source_id, s.title AS source_title, s.slug AS source_slug,
      NULL AS relation_id, NULL AS relation_kind,
      bn.book_id AS target_id,
      NULL AS target_title, NULL AS target_slug,
      NULL AS raw_target, NULL AS target_norm, NULL AS occurrence,
      0 AS unresolved,
      bn.book_id AS target_book_id, b.title AS target_book_title
    FROM book_notes bn
    JOIN notes s ON s.id = bn.note_id
    JOIN books b ON b.id = bn.book_id
    __BOOK_WHERE__
  ) u
`;

function filterSql(type: EdgeType|"all", noteId: string|undefined, bookId: string|undefined, direction: "outgoing"|"incoming"|"both") {
  const mk = (parts: string[]) => parts.length ? `WHERE ${parts.join(" AND ")}` : "";
  let w: string[] = [], t: string[] = [], b: string[] = [];
  if (noteId) {
    if (direction === "incoming") { w.push("l.target_note_id = ?"); t.push("r.target_id = ?"); b.push("1=0"); }
    else if (direction === "both") { w.push("(l.source_id = ? OR l.target_note_id = ?)"); t.push("(r.source_id = ? OR r.target_id = ?)"); b.push("bn.note_id = ?"); }
    else { w.push("l.source_id = ?"); t.push("r.source_id = ?"); b.push("bn.note_id = ?"); }
  }
  if (bookId) { b.push("bn.book_id = ?"); w.push("1=0"); t.push("1=0"); }
  if (type === "wikilink") { t = ["1=0"]; b = ["1=0"]; }
  else if (type === "typed") { w = ["1=0"]; b = ["1=0"]; }
  else if (type === "book_note") { w = ["1=0"]; t = ["1=0"]; }
  return { w: mk(w), t: mk(t), b: mk(b) };
}
function filterParams(type: EdgeType|"all", noteId: string|undefined, bookId: string|undefined, direction: "outgoing"|"incoming"|"both"): any[] {
  const p: any[] = [];
  const addNote = (mode: "single"|"both"|"none") => { if (!noteId || mode==="none") return; if (mode==="both") p.push(noteId, noteId); else p.push(noteId); };
  // wikilink
  if (type !== "typed" && type !== "book_note") {
    if (bookId) { /* 1=0 */ } else if (noteId) addNote(direction === "incoming" ? "single" : direction === "both" ? "both" : "single");
  }
  // typed
  if (type !== "wikilink" && type !== "book_note") {
    if (bookId) { /* 1=0 */ } else if (noteId) addNote(direction === "incoming" ? "single" : direction === "both" ? "both" : "single");
  }
  // book_note
  if (type !== "wikilink" && type !== "typed") {
    if (bookId) { if (noteId) { addNote("single"); p.push(bookId); } else p.push(bookId); }
    else if (noteId && direction !== "incoming") addNote("single");
  }
  return p;
}

export function listConnections(db: DatabaseSync, params: Record<string, any>): ConnectionsResponse {
  const type = parseType(params.type);
  const limit = clampLimit(params.limit);
  const order = parseOrder(params.order);
  const sortReq = parseSort(params.sort);
  const direction = parseDirection(params.direction);
  const noteId = typeof params.noteId === "string" && params.noteId.trim() ? params.noteId.trim() : undefined;
  const bookId = typeof params.bookId === "string" && params.bookId.trim() ? params.bookId.trim() : undefined;
  const cursor = typeof params.cursor === "string" && params.cursor ? dec(params.cursor) : null;

  // Deterministic sort: for created_at we use sort_created (real created_at for typed, source updated_at for others) to keep complete/stable; always tie-break by row_id.
  const sortCol = sortReq === "created_at" ? "sort_created" : "row_id";
  const dir = order === "desc" ? "DESC" : "ASC";
  const op = order === "desc" ? "<" : ">";
  const orderSql = `${sortCol} ${dir}, row_id ${dir}`;

  const wh = filterSql(type, noteId, bookId, direction);
  const fp = filterParams(type, noteId, bookId, direction);
  const baseSql = SELECT.replace("__WIKILINK_WHERE__", wh.w).replace("__TYPED_WHERE__", wh.t).replace("__BOOK_WHERE__", wh.b);

  let cursorWhere = "";
  const cursorParams: any[] = [];
  if (cursor && cursor.s === sortReq && (cursor.t === type || type === "all" || cursor.t)) {
    // Keyset: (sortCol, row_id) compared lexicographically in SQL via tuple logic
    cursorWhere = `WHERE (${sortCol} ${op} ? OR (${sortCol} = ? AND row_id ${op} ?))`;
    cursorParams.push(String(cursor.k ?? ""), String(cursor.k ?? ""), String(cursor.id ?? ""));
  }

  const sql = `${baseSql} ${cursorWhere} ORDER BY ${orderSql} LIMIT ?`;
  const rows = db.prepare(sql).all(...fp, ...cursorParams, limit + 1) as any[];
  const hasMore = rows.length > limit;
  const pageRows = rows.slice(0, limit);
  const items = pageRows.map(r => mapRow(r, noteId, direction));

  const countSql = `SELECT COUNT(*) AS c FROM (${baseSql})`;
  const total = Number((db.prepare(countSql).get(...fp) as any)?.c ?? 0);

  const last = pageRows[pageRows.length - 1];
  const nextCursor = hasMore && last ? enc({ t: type, s: sortReq, k: String(last[sortCol] ?? ""), id: String(last.row_id) }) : null;

  return { items, pageInfo: { limit, hasMore, nextCursor }, total, filters: { type, noteId: noteId ?? null, bookId: bookId ?? null, direction, sort: sortReq, order } };
}
