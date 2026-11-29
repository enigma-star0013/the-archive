import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { rippleFromEvent } from "../lib/motion";

export function TrashPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["trash"], queryFn: api.listTrash });
  const restore = useMutation({
    mutationFn: (id: string) => api.restoreNote(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["trash"] }); qc.invalidateQueries({ queryKey: ["notes"] }); },
  });
  const del = useMutation({
    mutationFn: (id: string) => api.deleteTrashed(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["trash"] }); },
  });

  const notes = q.data?.notes ?? [];

  return (
    <div className="trash-folio">
      <header className="trash-masthead">
        <p className="folio-ref meta">Folio IV · Records · Recovery ledger</p>
        <h1 className="trash-title">Records <span className="library-title-dim">awaiting recovery</span></h1>
        <p className="trash-lede muted">Trashed notes remain recoverable in this ledger until permanently deleted. Restoring returns a record to the live catalogue and its relations.</p>
      </header>

      {q.isLoading && <div className="status row"><span className="orbital-progress" aria-hidden="true" /> Loading ledger…</div>}
      {q.isError && <div className="banner conflict">Error: {(q.error as any)?.message}</div>}
      {(restore.isError || del.isError) && (
        <div className="banner conflict">Action failed: {((restore.error || del.error) as any)?.message}</div>
      )}

      {!q.isLoading && !q.isError && notes.length === 0 && (
        <div className="trash-empty">
          <p className="folio-ref meta">Ledger · Clear</p>
          <h2 style={{ margin: "0.2rem 0 0.35rem", fontFamily: "var(--font-editorial)" }}>No records in recovery</h2>
          <p className="muted" style={{ margin: 0 }}>The trash ledger is empty. Deleted notes will appear here until restored or permanently removed.</p>
        </div>
      )}

      {notes.length > 0 && (
        <section aria-label="Trashed records">
          <div className="catalogue-section-head">
            <div><p className="folio-ref meta">Ledger A · Trashed entries</p><h2 className="catalogue-section-title">Recover or remove</h2></div>
            <span className="meta muted">{notes.length} record{notes.length === 1 ? "" : "s"}</span>
          </div>
          <ul className="trash-ledger">
            {notes.map((n, i) => (
              <li key={n.id} className="trash-entry">
                <div className="trash-entry-ref meta" aria-hidden="true">R.{String(i + 1).padStart(2, "0")}</div>
                <div className="trash-entry-body">
                  <div className="trash-entry-main">
                    <span className="meta trash-badge">Trashed · recoverable</span>
                    <h3 className="trash-entry-title">{n.title || "Untitled"}</h3>
                    <p className="muted trash-entry-excerpt">{n.excerpt || "No excerpt"}</p>
                  </div>
                  <div className="trash-entry-actions">
                    <button className="btn-beacon primary ripple-host" onMouseDown={(e) => rippleFromEvent(e)} onClick={() => restore.mutate(n.id)} disabled={restore.isPending} aria-label={`Restore ${n.title || "Untitled"}`}>Restore to library</button>
                    <button className="danger ripple-host" onMouseDown={(e) => rippleFromEvent(e)} onClick={() => { if (confirm("Permanently delete this trashed note? This cannot be undone.")) del.mutate(n.id); }} disabled={del.isPending} aria-label={`Permanently delete ${n.title || "Untitled"}`}>Delete permanently</button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
