export interface OutgoingLink {
  occurrence: number;
  raw_target: string;
  target_norm: string;
  target_note_id: string | null;
  target_title: string | null;
  target_slug: string | null;
  target_live: number | null;
}

export interface Backlink {
  id: string;
  title: string;
  slug: string;
  updated_at: string;
}

export interface UnresolvedLink {
  raw_target: string;
  target_norm: string;
  occurrence: number;
}

export interface Tag {
  id: string;
  name: string;
  color: string | null;
}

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

export interface Note {
  cover_media_id?: string | null;
  id: string;
  title: string;
  slug: string;
  body: string;
  excerpt: string;
  language: string | null;
  pinned: number;
  archived: number;
  trashed_at: string | null;
  version: number;
  word_count: number;
  created_at: string;
  updated_at: string;
  tags?: Tag[];
  cover_url?: string | null;
  backlinks?: Backlink[];
  unresolvedLinks?: UnresolvedLink[];
  outgoingLinks?: OutgoingLink[];
}

export interface Collection {
  id: string;
  kind: string;
  title: string;
  description: string;
  color: string | null;
  icon: string | null;
  pinned: number;
  created_at: string;
  visibleItemCount: number;
  hasNote?: boolean;
}
export interface CollectionItem {
  note_id: string;
  position: number;
  added_at: string;
  note: Pick<Note,'id'|'title'|'slug'|'excerpt'|'updated_at'|'pinned'|'archived'|'version'|'cover_media_id'|'trashed_at'>;
}
export interface CollectionDetail {
  collection: Collection;
  items: CollectionItem[];
}

export type GraphNodeType = "note" | "book" | "unresolved";
export type GraphEdgeType = "wikilink" | "typed" | "book_note" | "similarity";

export interface GraphNode {
  id: string;
  type: GraphNodeType;
  label: string;
  noteId?: string | null;
  bookId?: string | null;
  unresolved?: boolean;
  rawTarget?: string | null;
  targetNorm?: string | null;
  pinned?: boolean;
  updatedAt?: string | null;
}

export interface GraphEdge {
  id: string;
  rowId: string;
  type: GraphEdgeType;
  source: string;
  target: string;
  directed: boolean;
  bidirectional?: boolean;
  relationKind?: string | null;
  label?: string | null;
  unresolved?: boolean;
  rawTarget?: string | null;
  targetNorm?: string | null;
  score?: number | null;
  sharedKeywords?: string[] | null;
  algorithm?: string | null;
  sourceRow?: { table: string; id?: string | null; source_id?: string | null; occurrence?: number | null; note_id?: string | null; book_id?: string | null; note_a_id?: string | null; note_b_id?: string | null };
}

export interface GraphTruncation {
  truncated: boolean;
  maxNodes: number;
  totalEligibleNodes: number;
  returnedNodes: number;
  returnedEdges: number;
  omittedNodes: number;
  complete: boolean;
  selection: { rule: string; focusApplied: boolean; neighborhoodIncluded: boolean; fillOrder: string[] };
}

export interface GraphResponse {
  focusNoteId: string | null;
  nodes: GraphNode[];
  edges: GraphEdge[];
  truncation: GraphTruncation;
}
