import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import type { GraphEdge, GraphNode } from "../types";
import { GraphCanvas } from "../components/GraphCanvas";

type EdgeFilter = "all" | "wikilink" | "typed" | "book_note" | "similarity";
type NodeFilter = "all" | "note" | "book" | "unresolved";

function matchesQuery(node: GraphNode, q: string): boolean {
  if (!q) return true;
  const s = q.toLowerCase();
  return (node.label || "").toLowerCase().includes(s) || (node.rawTarget || "").toLowerCase().includes(s) || (node.targetNorm || "").toLowerCase().includes(s);
}

export function GraphPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const focusNoteId = searchParams.get("focus") || undefined;
  const [q, setQ] = useState("");
  const [edgeFilter, setEdgeFilter] = useState<EdgeFilter>("all");
  const [nodeFilter, setNodeFilter] = useState<NodeFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["graph", focusNoteId || ""],
    queryFn: () => api.getGraph(focusNoteId ? { focusNoteId } : undefined),
  });

  const filtered = useMemo(() => {
    if (!data) return null;
    const nodePass = new Set<string>();
    for (const n of data.nodes) {
      if (nodeFilter !== "all" && n.type !== nodeFilter) continue;
      if (!matchesQuery(n, q)) continue;
      nodePass.add(n.id);
    }
    if (selectedId && data.nodes.some(n => n.id === selectedId)) nodePass.add(selectedId);
    const nodes = data.nodes.filter(n => nodePass.has(n.id));
    const ids = new Set(nodes.map(n => n.id));
    const edges = data.edges.filter(e => ids.has(e.source) && ids.has(e.target) && (edgeFilter === "all" || e.type === edgeFilter));
    return { nodes, edges, full: data };
  }, [data, q, edgeFilter, nodeFilter, selectedId]);

  const fullNodesById = useMemo(() => new Map((data?.nodes || []).map(n => [n.id, n])), [data]);
  const selected = selectedId ? (fullNodesById.get(selectedId) || null) : null;
  const inspectorEdges = useMemo(() => {
    if (!data || !selectedId) return { incoming: [] as GraphEdge[], outgoing: [] as GraphEdge[] };
    const incoming = data.edges.filter(e => e.target === selectedId);
    const outgoing = data.edges.filter(e => e.source === selectedId);
    return { incoming, outgoing };
  }, [data, selectedId]);

  function openNode(n: GraphNode) {
    if (n.type === "note" && n.noteId) navigate(`/notes/${n.noteId}`);
  }
  function focusNode(n: GraphNode) {
    if (n.type === "note" && n.noteId) setSearchParams({ focus: n.noteId });
  }

  const counts = useMemo(() => {
    const nodes = filtered?.nodes ?? [];
    return {
      note: nodes.filter(n => n.type === "note").length,
      book: nodes.filter(n => n.type === "book").length,
      unresolved: nodes.filter(n => n.type === "unresolved").length,
      edges: filtered?.edges.length ?? 0,
      similarity: (filtered?.edges ?? []).filter(e => e.type === "similarity").length,
    };
  }, [filtered]);

  return (
    <main className="graph-atlas" aria-label="Knowledge graph atlas">
      <header className="atlas-masthead">
        <div className="atlas-masthead-main">
          <p className="folio-ref meta">Folio III · Atlas · Bounded projection</p>
          <h1 className="atlas-title">Knowledge <span className="library-title-dim">Atlas</span></h1>
          <p className="muted atlas-lede">A cartographic view of notes and their relations. Similarity edges are inferred from shared meaningful keywords; the projection is capped and functional, and the instruments below control the same live graph data.</p>
        </div>
        <div className="atlas-instruments glass-surface" role="group" aria-label="Graph instruments">
          <label className="atlas-instrument"><span className="meta">Search</span><input aria-label="Search graph nodes" className="input" placeholder="Find a node…" value={q} onChange={(e) => setQ(e.target.value)} /></label>
          <label className="atlas-instrument"><span className="meta">Edges</span>
            <select aria-label="Filter edge type" className="input" value={edgeFilter} onChange={(e) => setEdgeFilter(e.target.value as EdgeFilter)}>
              <option value="all">All edges</option><option value="wikilink">Wikilinks</option><option value="typed">Typed</option><option value="book_note">Book-note</option><option value="similarity">Content similarity</option>
            </select>
          </label>
          <label className="atlas-instrument"><span className="meta">Nodes</span>
            <select aria-label="Filter node type" className="input" value={nodeFilter} onChange={(e) => setNodeFilter(e.target.value as NodeFilter)}>
              <option value="all">All nodes</option><option value="note">Notes</option><option value="book">Books</option><option value="unresolved">Unresolved</option>
            </select>
          </label>
          <div className="atlas-instrument atlas-instrument-actions">
            <span className="meta">Actions</span>
            <div className="row" style={{ gap: "0.35rem" }}>
              {focusNoteId ? <button className="btn" type="button" onClick={() => setSearchParams({})}>Clear focus</button> : null}
              <button className="btn btn-beacon" type="button" onClick={() => refetch()}>Refresh</button>
            </div>
          </div>
        </div>
      </header>

      {data?.truncation ? (
        <div className="atlas-status meta" role="status">
          {data.truncation.truncated
            ? `Capped projection: ${data.truncation.returnedNodes}/${data.truncation.totalEligibleNodes} nodes, ${data.truncation.returnedEdges} edges shown. Omitted ${data.truncation.omittedNodes}.`
            : `Complete projection: ${data.truncation.returnedNodes} nodes, ${data.truncation.returnedEdges} edges.`}
          {data.focusNoteId ? ` Focus neighborhood: ${data.focusNoteId}.` : ""}
        </div>
      ) : null}

      {isLoading ? <div className="panel glass-surface atlas-panel"><span className="row"><span className="orbital-progress" aria-hidden="true" /> Loading atlas…</span></div> : null}
      {isError ? (
        <div className="panel glass-surface atlas-panel">
          <p>Could not load graph.</p>
          <pre className="muted" style={{ whiteSpace: "pre-wrap" }}>{String((error as any)?.message || error)}</pre>
          <button className="btn btn-beacon" type="button" onClick={() => refetch()}>Retry</button>
        </div>
      ) : null}
      {!isLoading && !isError && data && data.nodes.length === 0 ? (
        <div className="panel glass-surface atlas-panel atlas-empty">
          <p className="folio-ref meta">Chart I · Empty field</p>
          <h2 style={{ margin: "0.2rem 0 0.35rem", fontFamily: "var(--font-editorial)" }}>No graph nodes to show</h2>
          <p className="muted" style={{ margin: 0 }}>Create notes and wikilinks (<code>[[Target]]</code>), typed relations, or book-note associations to populate the atlas.</p>
        </div>
      ) : null}

      {!isLoading && !isError && filtered && filtered.nodes.length > 0 ? (
        <div className="atlas-workbench">
          <div className="atlas-chart-col">
            <div className="atlas-legend glass-surface" aria-label="Legend">
              <span className="meta atlas-legend-title">Legend</span>
              <span className="atlas-legend-item"><i className="atlas-dot note" aria-hidden="true" />Notes {counts.note}</span>
              <span className="atlas-legend-item"><i className="atlas-dot book" aria-hidden="true" />Books {counts.book}</span>
              <span className="atlas-legend-item"><i className="atlas-dot unresolved" aria-hidden="true" />Unresolved {counts.unresolved}</span>
              <span className="atlas-legend-item"><i className="atlas-line" aria-hidden="true" />Edges {counts.edges}</span>
              <span className="atlas-legend-item"><i className="atlas-line similarity" aria-hidden="true" />Similarity {counts.similarity}</span>
            </div>
            <div className="graph-canvas-wrap atlas-canvas-wrap">
              <GraphCanvas
                nodes={filtered.nodes}
                edges={filtered.edges}
                selectedId={selectedId}
                onSelect={setSelectedId}
                onOpen={openNode}
                focusId={data?.focusNoteId ? `note:${data.focusNoteId}` : null}
              />
            </div>
            <section className="panel glass-surface atlas-panel atlas-list-panel" aria-labelledby="graph-list-heading">
              <div className="catalogue-section-head" style={{ marginBottom: "0.5rem" }}>
                <div><p className="folio-ref meta">Index · Accessible</p><h2 id="graph-list-heading" className="catalogue-section-title">Keyboard list (alternative)</h2></div>
                <span className="meta muted">Showing up to 200</span>
              </div>
              <div style={{ maxHeight: 220, overflow: "auto" }}>
                <table className="atlas-table">
                  <thead><tr><th style={{ textAlign: "left" }}>Node</th><th style={{ textAlign: "left" }}>Type</th><th style={{ textAlign: "left" }}>Actions</th></tr></thead>
                  <tbody>
                    {filtered.nodes.slice(0, 200).map(n => (
                      <tr key={n.id}>
                        <td>{n.label}{n.unresolved ? <span className="muted"> (unresolved)</span> : null}</td>
                        <td><span className="meta">{n.type}</span></td>
                        <td className="atlas-table-actions">
                          <button className="btn" type="button" onClick={() => setSelectedId(n.id)}>Select</button>
                          {n.type === "note" && n.noteId ? <button className="btn" type="button" onClick={() => openNode(n)}>Open</button> : null}
                          {n.type === "note" && n.noteId ? <button className="btn" type="button" onClick={() => focusNode(n)}>Focus</button> : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {filtered.nodes.length > 200 ? <p className="muted small">Showing first 200 nodes in list; use filters/search or canvas.</p> : null}
              </div>
            </section>
          </div>
          <aside className="panel glass-surface atlas-panel atlas-inspector" aria-labelledby="graph-inspector-heading">
            <div className="catalogue-section-head" style={{ marginBottom: "0.5rem" }}>
              <div><p className="folio-ref meta">Instrument · Inspector</p><h2 id="graph-inspector-heading" className="catalogue-section-title">Selected node</h2></div>
            </div>
            {!selected ? <p className="muted">Select a node on the canvas or list to inspect its connections.</p> : (
              <div>
                <div className="atlas-inspector-head">
                  <div><strong style={{ fontFamily: "var(--font-editorial)", fontSize: "1.15rem" }}>{selected.label}</strong></div>
                  <div className="muted meta">Type: {selected.type}{selected.pinned ? " · pinned" : ""}{selected.unresolved ? " · unresolved" : ""}</div>
                  {selected.rawTarget ? <div className="muted meta" style={{ marginTop: 4 }}>rawTarget: {selected.rawTarget} · targetNorm: {selected.targetNorm}</div> : null}
                  <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                    {selected.type === "note" && selected.noteId ? <button className="btn btn-beacon" type="button" onClick={() => openNode(selected)}>Open note</button> : null}
                    {selected.type === "note" && selected.noteId ? <button className="btn" type="button" onClick={() => focusNode(selected)}>Focus neighborhood</button> : null}
                    {selected.type === "book" ? <span className="muted">No book page in current UI.</span> : null}
                  </div>
                </div>
                <h3 className="atlas-subhead">Outgoing ({inspectorEdges.outgoing.length})</h3>
                <ul className="atlas-edge-list">
                  {inspectorEdges.outgoing.map(e => { const t = fullNodesById.get(e.target); return <li key={e.id}><EdgeLabel edge={e} /> → <button className="atlas-link-btn" type="button" onClick={() => t && setSelectedId(t.id)}>{t?.label || e.target}</button></li>; })}
                  {inspectorEdges.outgoing.length === 0 ? <li className="muted">None in projection.</li> : null}
                </ul>
                <h3 className="atlas-subhead">Incoming ({inspectorEdges.incoming.length})</h3>
                <ul className="atlas-edge-list">
                  {inspectorEdges.incoming.map(e => { const s = fullNodesById.get(e.source); return <li key={e.id}><button className="atlas-link-btn" type="button" onClick={() => s && setSelectedId(s.id)}>{s?.label || e.source}</button> → <EdgeLabel edge={e} /></li>; })}
                  {inspectorEdges.incoming.length === 0 ? <li className="muted">None in projection.</li> : null}
                </ul>
                <p className="muted small" style={{ marginTop: 10 }}>Inspector reflects current projection. For complete paginated truth, use <code>/api/connections</code>.</p>
              </div>
            )}
          </aside>
        </div>
      ) : null}
    </main>
  );
}

function EdgeLabel({ edge }: { edge: GraphEdge }) {
  if (edge.type === "similarity") {
    const pct = typeof edge.score === "number" ? ` ${Math.round(edge.score * 100)}%` : "";
    const keywords = (edge.sharedKeywords || []).join(", ");
    return (
      <span className="muted meta" title={keywords ? `Shared keywords: ${keywords}` : undefined}>
        [similarity{pct}{keywords ? ` · ${keywords}` : ""}]
      </span>
    );
  }
  const kind = edge.type === "typed" ? `typed${edge.relationKind ? `:${edge.relationKind}` : ""}` : edge.type;
  return <span className="muted meta">[{kind}{edge.unresolved ? ", unresolved" : ""}]</span>;
}
