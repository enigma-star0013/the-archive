import type { DatabaseSync } from "node:sqlite";
import { ensureSimilarityFresh } from "./similarityService.ts";

export const GRAPH_MAX_NODES = 1500;

type NodeType = "note" | "book" | "unresolved";
type EdgeType = "wikilink" | "typed" | "book_note" | "similarity";

export type GraphNode = {
  id: string; // stable graph node id (note/book UUID, or unresolved:${target_norm})
  type: NodeType;
  label: string;
  noteId?: string | null;
  bookId?: string | null;
  unresolved?: boolean;
  rawTarget?: string | null;
  targetNorm?: string | null;
  pinned?: boolean;
  updatedAt?: string | null;
};

export type GraphEdge = {
  id: string; // rowId/source-row identity, stable
  rowId: string;
  type: EdgeType;
  source: string; // graph node id
  target: string; // graph node id
  directed: boolean;
  bidirectional?: boolean;
  relationKind?: string | null;
  label?: string | null;
  unresolved?: boolean;
  rawTarget?: string | null;
  targetNorm?: string | null;
  /** Content-similarity only: normalized strength (0..1) and the keywords that produced it. */
  score?: number | null;
  sharedKeywords?: string[] | null;
  algorithm?: string | null;
  sourceRow: { table: "note_links" | "note_relations" | "book_notes" | "note_similarity_edges"; id?: string | null; source_id?: string | null; occurrence?: number | null; note_id?: string | null; book_id?: string | null; note_a_id?: string | null; note_b_id?: string | null };
};

export type GraphProjection = {
  focusNoteId: string | null;
  nodes: GraphNode[];
  edges: GraphEdge[];
  truncation: {
    truncated: boolean;
    maxNodes: number;
    totalEligibleNodes: number;
    returnedNodes: number;
    returnedEdges: number;
    omittedNodes: number;
    complete: boolean;
    selection: {
      rule: string;
      focusApplied: boolean;
      neighborhoodIncluded: boolean;
      fillOrder: string[];
    };
  };
};

type RawEdge = GraphEdge & { _fromLiveNote?: string; _toLiveNote?: string };

function parseKeywordList(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((value): value is string => typeof value === "string");
  } catch {
    return [];
  }
}

function nId(noteId: string) { return `note:${noteId}`; }
function bId(bookId: string) { return `book:${bookId}`; }
function uId(targetNorm: string) { return `unresolved:${targetNorm}`; }

function nodeFillGroup(n: GraphNode): number {
  if (n.type === "note") return n.pinned ? 1 : 2;
  if (n.type === "book") return 3;
  return 4; // unresolved
}
function nodeFillKey(n: GraphNode): [number, string, string] {
  // sort asc: group, then updated desc => invert by prefixing, then id asc
  const g = nodeFillGroup(n);
  const upd = (n.updatedAt || "");
  // for desc updated, use a sortable inverse-ish key by comparing reversed logic in sorter
  return [g, upd, n.id];
}

export function getGraphProjection(db: DatabaseSync, opts: { focusNoteId?: string | null }): GraphProjection {
  // Materialize/refresh content-similarity edges before reading the projection.
  // Tokenization is incremental (only notes whose text changed are re-tokenized),
  // but pair generation and the global per-note cap always run over the complete
  // live-note token set inside one transaction. The no-op path writes nothing.
  ensureSimilarityFresh(db);

  const focusNoteId = (opts.focusNoteId && String(opts.focusNoteId).trim()) || null;

  // Validate focus exists and is live (not trashed). If missing/trashed, ignore focus but keep metadata null.
  let focusApplied = false;
  let focusNodeKey: string | null = null;
  if (focusNoteId) {
    const f = db.prepare(`SELECT id FROM notes WHERE id = ? AND trashed_at IS NULL`).get(focusNoteId) as any;
    if (f?.id) { focusApplied = true; focusNodeKey = nId(focusNoteId); }
  }

  // Load all eligible edges from approved tables only. Never touch external `links` table.
  const edges: RawEdge[] = [];
  const nodesByKey = new Map<string, GraphNode>();

  // Notes metadata for participating/fill candidates (live only).
  const noteRows = db.prepare(`
    SELECT id, title, excerpt, pinned, updated_at
    FROM notes
    WHERE trashed_at IS NULL
  `).all() as any[];
  const noteMeta = new Map<string, any>();
  for (const r of noteRows) noteMeta.set(r.id, r);

  // Books metadata.
  const bookRows = db.prepare(`SELECT id, title, author, updated_at FROM books`).all() as any[];
  const bookMeta = new Map<string, any>();
  for (const r of bookRows) bookMeta.set(r.id, r);

  function ensureNoteNode(id: string) {
    const key = nId(id);
    if (nodesByKey.has(key)) return key;
    const m = noteMeta.get(id);
    if (!m) return null; // trashed/deleted - not a live note node
    nodesByKey.set(key, {
      id: key, type: "note", label: String(m.title || "Untitled"), noteId: id,
      pinned: !!m.pinned, updatedAt: m.updated_at ?? null,
    });
    return key;
  }
  function ensureBookNode(id: string) {
    const key = bId(id);
    if (nodesByKey.has(key)) return key;
    const m = bookMeta.get(id);
    nodesByKey.set(key, {
      id: key, type: "book", label: String(m?.title || "Untitled book"), bookId: id,
      updatedAt: m?.updated_at ?? null,
    });
    return key;
  }
  function ensureUnresolvedNode(rawTarget: string, targetNorm: string) {
    const norm = String(targetNorm || rawTarget || "").trim();
    if (!norm) return null;
    const key = uId(norm);
    if (nodesByKey.has(key)) return key;
    nodesByKey.set(key, {
      id: key, type: "unresolved", label: String(rawTarget || norm), noteId: null,
      unresolved: true, rawTarget: String(rawTarget || norm), targetNorm: norm,
    });
    return key;
  }

  // Wikilinks: note_links. Resolved only to live non-trashed target; otherwise unresolved node (preserve semantics).
  const linkRows = db.prepare(`
    SELECT l.source_id, l.occurrence, l.raw_target, l.target_norm, l.target_note_id,
           s.title AS source_title, s.trashed_at AS source_trashed,
           t.id AS live_target_id, t.title AS target_title, t.trashed_at AS target_trashed
    FROM note_links l
    JOIN notes s ON s.id = l.source_id
    LEFT JOIN notes t ON t.id = l.target_note_id
    WHERE s.trashed_at IS NULL
  `).all() as any[];
  for (const r of linkRows) {
    const src = ensureNoteNode(r.source_id);
    if (!src) continue;
    let dst: string | null = null;
    let unresolved = false;
    if (r.live_target_id && !r.target_trashed) {
      dst = ensureNoteNode(r.live_target_id);
    }
    if (!dst) {
      unresolved = true;
      dst = ensureUnresolvedNode(r.raw_target, r.target_norm);
    }
    if (!dst) continue;
    const rowId = `note_link:${r.source_id}:${r.occurrence}`;
    edges.push({
      id: rowId, rowId, type: "wikilink", source: src, target: dst,
      directed: false, unresolved, rawTarget: r.raw_target ?? null, targetNorm: r.target_norm ?? null,
      label: unresolved ? (r.raw_target ?? r.target_norm ?? null) : (r.target_title ?? null),
      sourceRow: { table: "note_links", source_id: r.source_id, occurrence: Number(r.occurrence) },
    });
  }

  // Typed relations: directional, only between live non-trashed notes.
  const relRows = db.prepare(`
    SELECT r.id, r.source_id, r.target_id, r.kind, r.created_at,
           s.trashed_at AS s_trash, t.trashed_at AS t_trash
    FROM note_relations r
    JOIN notes s ON s.id = r.source_id
    JOIN notes t ON t.id = r.target_id
    WHERE s.trashed_at IS NULL AND t.trashed_at IS NULL
  `).all() as any[];
  for (const r of relRows) {
    const src = ensureNoteNode(r.source_id);
    const dst = ensureNoteNode(r.target_id);
    if (!src || !dst) continue;
    const rowId = `note_relation:${r.id}`;
    edges.push({
      id: rowId, rowId, type: "typed", source: src, target: dst,
      directed: true, relationKind: r.kind ?? null, label: r.kind ?? null,
      sourceRow: { table: "note_relations", id: r.id },
    });
  }

  // Book-note associations: bidirectional association, only where note is live.
  const bnRows = db.prepare(`
    SELECT bn.note_id, bn.book_id, n.trashed_at
    FROM book_notes bn
    JOIN notes n ON n.id = bn.note_id
    WHERE n.trashed_at IS NULL
  `).all() as any[];
  for (const r of bnRows) {
    const src = ensureNoteNode(r.note_id);
    const dst = ensureBookNode(r.book_id);
    if (!src || !dst) continue;
    const rowId = `book_note:${r.note_id}:${r.book_id}`;
    edges.push({
      id: rowId, rowId, type: "book_note", source: src, target: dst,
      directed: false, bidirectional: true, label: bookMeta.get(r.book_id)?.title ?? null,
      sourceRow: { table: "book_notes", note_id: r.note_id, book_id: r.book_id },
    });
  }

  // Content similarity: derived edges from shared meaningful keywords (Constellation 2.0 / M1).
  // Undirected, bidirectional, always explainable through score + sharedKeywords.
  const simRows = db.prepare(`
    SELECT e.a_id, e.b_id, e.score, e.shared_keywords, e.algo
    FROM note_similarity_edges e
    JOIN notes a ON a.id = e.a_id AND a.trashed_at IS NULL
    JOIN notes b ON b.id = e.b_id AND b.trashed_at IS NULL
    ORDER BY e.a_id ASC, e.b_id ASC
  `).all() as any[];
  for (const r of simRows) {
    const src = ensureNoteNode(r.a_id);
    const dst = ensureNoteNode(r.b_id);
    if (!src || !dst || src === dst) continue;
    const rowId = `similarity:${r.a_id}:${r.b_id}`;
    edges.push({
      id: rowId, rowId, type: "similarity", source: src, target: dst,
      directed: false, bidirectional: true,
      score: Number(r.score) || 0,
      sharedKeywords: parseKeywordList(r.shared_keywords),
      algorithm: r.algo ?? null,
      label: null,
      sourceRow: { table: "note_similarity_edges", note_a_id: r.a_id, note_b_id: r.b_id },
    });
  }

  // Eligible nodes = all live non-trashed notes, plus books/unresolved participating in eligible edges.
  // Isolated notes are eligible (no fabricated edges). Books remain represented when participating in book-note associations.
  for (const id of noteMeta.keys()) ensureNoteNode(id);
  const eligibleKeys = new Set<string>();
  for (const [key, node] of nodesByKey.entries()) {
    if (node.type === "note" || node.type === "book" || node.type === "unresolved") eligibleKeys.add(key);
  }
  if (focusNodeKey) eligibleKeys.add(focusNodeKey);

  const totalEligibleNodes = eligibleKeys.size;

  // Selection under cap.
  const selected = new Set<string>();
  const neighborhoodIncluded = !!focusNodeKey;
  if (focusNodeKey) {
    selected.add(focusNodeKey);
    for (const e of edges) {
      if (e.source === focusNodeKey) selected.add(e.target);
      if (e.target === focusNodeKey) selected.add(e.source);
    }
  }

  const allEligible = Array.from(eligibleKeys).map(k => nodesByKey.get(k)).filter(Boolean) as GraphNode[];
  let truncated = false;
  if (totalEligibleNodes <= GRAPH_MAX_NODES) {
    for (const k of eligibleKeys) selected.add(k);
  } else {
    truncated = true;
    // Keep focus+neighborhood (if they alone exceed cap, keep deterministic prefix including focus first).
    if (selected.size > GRAPH_MAX_NODES) {
      const forced = Array.from(selected);
      // ensure focus first
      forced.sort((a, b) => (a === focusNodeKey ? -1 : b === focusNodeKey ? 1 : a.localeCompare(b)));
      selected.clear();
      for (const k of forced.slice(0, GRAPH_MAX_NODES)) selected.add(k);
    } else {
      const remaining = allEligible.filter(n => !selected.has(n.id));
      remaining.sort((a, b) => {
        const ga = nodeFillGroup(a), gb = nodeFillGroup(b);
        if (ga !== gb) return ga - gb;
        // within notes/books: updated desc, id asc
        if (ga <= 3) {
          const ua = a.updatedAt || "", ub = b.updatedAt || "";
          if (ua !== ub) return ub.localeCompare(ua);
        }
        return a.id.localeCompare(b.id);
      });
      for (const n of remaining) {
        if (selected.size >= GRAPH_MAX_NODES) break;
        selected.add(n.id);
      }
    }
  }

  // Include only edges whose endpoints are represented. (Preserves unresolved node semantics.)
  const finalEdges = edges.filter(e => selected.has(e.source) && selected.has(e.target));
  const finalNodes = Array.from(selected).map(k => nodesByKey.get(k)).filter(Boolean) as GraphNode[];
  // stable output order
  finalNodes.sort((a, b) => (a.type + ":" + a.id).localeCompare(b.type + ":" + b.id));
  finalEdges.sort((a, b) => a.id.localeCompare(b.id));

  const returnedNodes = finalNodes.length;
  const returnedEdges = finalEdges.length;
  return {
    focusNoteId: focusApplied ? focusNoteId : null,
    nodes: finalNodes,
    edges: finalEdges,
    truncation: {
      truncated,
      maxNodes: GRAPH_MAX_NODES,
      totalEligibleNodes,
      returnedNodes,
      returnedEdges,
      omittedNodes: Math.max(0, totalEligibleNodes - returnedNodes),
      complete: !truncated && returnedNodes === totalEligibleNodes,
      selection: {
        rule: "All live non-trashed notes are eligible (including isolated; no fabricated edges). Books/unresolved are eligible when participating in book-note/wikilink edges. Content-similarity edges are derived from shared meaningful keywords and are only projected between live notes. Include every eligible node when <=1500. If focusNoteId is a live note, include focus + direct neighborhood first. If capped, fill remaining capacity by: pinned notes, recently updated notes, books, unresolved nodes; tie-break by updated_at desc then stable id asc (unresolved by stable id asc). Include only edges whose endpoints are represented.",
        focusApplied,
        neighborhoodIncluded,
        fillOrder: ["focus+direct_neighborhood", "pinned_notes", "recently_updated_notes", "books", "unresolved_nodes", "stable_id_tiebreak"],
      },
    },
  };
}
