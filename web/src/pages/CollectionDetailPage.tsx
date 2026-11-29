import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router";
import { api } from "../api";
import type { CollectionItem } from "../types";
import { rippleFromEvent } from "../lib/motion";

export function CollectionDetailPage() {
  const { id = "" } = useParams();
  const qc = useQueryClient();
  const nav = useNavigate();
  const q = useQuery({ queryKey: ["collection", id], queryFn: () => api.getCollection(id), enabled: !!id });
  const notesQ = useQuery({ queryKey: ["notes"], queryFn: api.listNotes });
  const [rename, setRename] = useState<string | null>(null);
  const [desc, setDesc] = useState<string | null>(null);
  const [addNoteId, setAddNoteId] = useState("");
  const [msg, setMsg] = useState("");

  const invalidate = () => { qc.invalidateQueries({ queryKey: ["collection", id] }); qc.invalidateQueries({ queryKey: ["collections"] }); qc.invalidateQueries({ queryKey: ["noteCollections"] }); };
  const update = useMutation({ mutationFn: (patch: any) => api.updateCollection(id, patch), onSuccess: () => { setMsg(""); invalidate(); }, onError: (e: any) => setMsg(e?.message || "Update failed.") });
  const del = useMutation({ mutationFn: () => api.deleteCollection(id), onSuccess: () => { qc.invalidateQueries({ queryKey: ["collections"] }); nav("/library"); }, onError: (e: any) => setMsg(e?.message || "Delete failed.") });
  const add = useMutation({ mutationFn: (noteId: string) => api.addCollectionItem(id, noteId), onSuccess: () => { setAddNoteId(""); setMsg(""); invalidate(); }, onError: (e: any) => setMsg(e?.message || "Could not add note.") });
  const remove = useMutation({ mutationFn: (noteId: string) => api.removeCollectionItem(id, noteId), onSuccess: () => { setMsg(""); invalidate(); }, onError: (e: any) => setMsg(e?.message || "Could not remove note.") });
  const reorder = useMutation({ mutationFn: (noteIds: string[]) => api.reorderCollectionItems(id, noteIds), onSuccess: () => { setMsg(""); invalidate(); }, onError: (e: any) => setMsg(e?.message || "Could not reorder.") });

  const available = useMemo(() => {
    const member = new Set((q.data?.items ?? []).map((i: CollectionItem) => i.note_id));
    return (notesQ.data?.notes ?? []).filter((n) => !member.has(n.id));
  }, [notesQ.data, q.data]);

  function move(index: number, dir: -1 | 1) {
    const items = q.data?.items ?? [];
    const j = index + dir;
    if (j < 0 || j >= items.length) return;
    const ids = items.map((it: CollectionItem) => it.note_id);
    [ids[index], ids[j]] = [ids[j], ids[index]];
    reorder.mutate(ids);
  }

  if (q.isLoading) return <div className="status row"><span className="orbital-progress" aria-hidden="true" /> Loading collection…</div>;
  if (q.isError || !q.data) return <div className="banner conflict">Error: {(q.error as any)?.message || "Collection not found."} <Link to="/library">Back to Library</Link></div>;
  const c = q.data.collection;
  const titleVal = rename ?? c.title;
  const descVal = desc ?? (c.description || "");
  const items = q.data.items;
  const collRef = id.slice(0, 4).toUpperCase() || "COLL";

  return (
    <div className="collection-folio">
      <header className="collection-masthead">
        <p className="folio-ref meta">Folio III · Division · Ref {collRef}</p>
        <div className="collection-masthead-grid">
          <div className="collection-masthead-main">
            <label className="meta collection-field-label" htmlFor="collection-title">Division title</label>
            <input id="collection-title" aria-label="Collection title" className="collection-title-input" value={titleVal} onChange={(e) => setRename(e.target.value)} />
            <label className="meta collection-field-label" htmlFor="collection-desc" style={{ marginTop: "0.7rem" }}>Catalogue note</label>
            <textarea id="collection-desc" aria-label="Description" className="collection-desc-input" value={descVal} onChange={(e) => setDesc(e.target.value)} placeholder="Description (optional)" rows={3} />
            <div className="collection-meta-strip meta">
              <span>{c.visibleItemCount} live note{c.visibleItemCount === 1 ? "" : "s"}</span>
              <span className="home-spread-dot" aria-hidden="true" />
              <span>{c.pinned ? "Pinned division" : "Unpinned"}</span>
              <span className="home-spread-dot" aria-hidden="true" />
              <span>{c.kind}</span>
            </div>
          </div>
          <aside className="collection-masthead-aside glass-surface" aria-label="Division controls">
            <p className="meta collection-aside-kicker">Division controls</p>
            <div className="collection-aside-actions">
              <button type="button" className="primary btn-beacon ripple-host" onMouseDown={(e) => rippleFromEvent(e, true)} onClick={() => update.mutate({ title: titleVal.trim(), description: descVal })} disabled={update.isPending || !titleVal.trim() || (titleVal.trim() === c.title && descVal === (c.description || ""))}>Save division</button>
              <button type="button" className="ripple-host" onMouseDown={(e) => rippleFromEvent(e, true)} onClick={() => update.mutate({ pinned: !c.pinned })} disabled={update.isPending}>{c.pinned ? "Unpin" : "Pin"}</button>
              <button type="button" className="danger ripple-host" onMouseDown={(e) => rippleFromEvent(e)} onClick={() => { if (confirm(`Delete collection “${c.title}”? Notes will not be deleted.`)) del.mutate(); }} disabled={del.isPending}>Delete collection</button>
              <Link to="/library" className="button-like btn-aurora" style={{ textAlign: "center" }}>Back to Library</Link>
            </div>
            <p className="meta muted" style={{ margin: "0.5rem 0 0" }}>Ref {collRef} · Manual order preserved</p>
          </aside>
        </div>
      </header>

      {msg && <div className="banner conflict">{msg}</div>}

      <div className="collection-spread">
        <section className="collection-register" aria-label="Collection items">
          <div className="catalogue-section-head">
            <div><p className="folio-ref meta">Register A · Held entries</p><h2 className="catalogue-section-title">Contents in order</h2></div>
            <span className="meta muted">{items.length} entr{items.length === 1 ? "y" : "ies"}</span>
          </div>
          {items.length === 0 && <div className="empty catalogue-empty">This division is empty. Add live notes from the accession panel.</div>}
          {items.length > 0 && (
            <ol className="collection-register-list">
              {items.map((it: CollectionItem, idx: number) => (
                <li key={it.note_id} className="collection-entry">
                  <div className="collection-entry-ref meta" aria-hidden="true">{String(idx + 1).padStart(2, "0")}</div>
                  <div className="collection-entry-body">
                    <div className="collection-entry-main">
                      <span className="meta collection-entry-mark">{it.note.pinned ? "Pinned · " : ""}v{it.note.version} · {collRef}.{String(idx + 1).padStart(2, "0")}</span>
                      <h3 className="collection-entry-title"><Link to={`/notes/${it.note_id}`}>{it.note.title || "Untitled"}</Link></h3>
                      {it.note.excerpt ? <p className="collection-entry-excerpt">{it.note.excerpt}</p> : null}
                    </div>
                    <div className="collection-entry-actions" aria-label={`Actions for ${it.note.title || "note"}`}>
                      <button type="button" aria-label="Move up" className="ripple-host" onMouseDown={(e) => rippleFromEvent(e)} onClick={() => move(idx, -1)} disabled={idx === 0 || reorder.isPending}>↑</button>
                      <button type="button" aria-label="Move down" className="ripple-host" onMouseDown={(e) => rippleFromEvent(e)} onClick={() => move(idx, 1)} disabled={idx === items.length - 1 || reorder.isPending}>↓</button>
                      <button type="button" className="danger" onClick={() => { if (confirm(`Remove “${it.note.title || "this note"}” from the collection?`)) remove.mutate(it.note_id); }} disabled={remove.isPending}>Remove</button>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>

        <aside className="collection-accession" aria-label="Add notes">
          <div className="catalogue-section-head">
            <div><p className="folio-ref meta">Accession · Add entry</p><h2 className="catalogue-section-title">Bring a note into this division</h2></div>
          </div>
          <div className="collection-accession-panel glass-surface">
            <label className="meta" htmlFor="add-note-select">Choose a live note</label>
            <select id="add-note-select" aria-label="Choose a note to add" value={addNoteId} onChange={(e) => setAddNoteId(e.target.value)} style={{ marginTop: "0.35rem", width: "100%" }}>
              <option value="">Choose a live note…</option>
              {available.map((n) => <option key={n.id} value={n.id}>{n.pinned ? "📌 " : ""}{n.title || "Untitled"}</option>)}
            </select>
            <button type="button" className="primary btn-acid-pulse ripple-host" style={{ marginTop: "0.6rem" }} onMouseDown={(e) => rippleFromEvent(e, true)} onClick={() => addNoteId && add.mutate(addNoteId)} disabled={!addNoteId || add.isPending}>Add to division</button>
            <p className="muted small" style={{ margin: "0.7rem 0 0" }}>Trashed notes cannot be added. Trashed members are hidden and reappear on restore.</p>
          </div>
          <div className="collection-accession-note">
            <p className="meta" style={{ margin: 0 }}>Order & identity</p>
            <p className="muted small" style={{ margin: "0.3rem 0 0" }}>This register keeps manual sequence. Reorder with ↑ ↓; removing an entry leaves the note itself intact.</p>
          </div>
        </aside>
      </div>
    </div>
  );
}
