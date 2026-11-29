import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router";
import { api } from "../api";
import type { Collection } from "../types";
import { createNoteWithFallback } from "../lib/createNoteWithFallback";
import { rippleFromEvent, staggerStyle, useMagnetic, useReveal, useSpotlight } from "../lib/motion";

function pad(n: number) {
  return String(n).padStart(2, "0");
}

export function LibraryPage() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [filterTagIds, setFilterTagIds] = useState<string[]>([]);
  const [manageOpen, setManageOpen] = useState(false);
  const [newTagName, setNewTagName] = useState("");
  const [tagError, setTagError] = useState("");
  const [newCollectionTitle, setNewCollectionTitle] = useState("");
  const [collectionError, setCollectionError] = useState("");
  const q = useQuery({ queryKey: ["notes"], queryFn: api.listNotes });
  const tagsQ = useQuery({ queryKey: ["tags"], queryFn: api.listTags });
  const collectionsQ = useQuery({ queryKey: ["collections"], queryFn: api.listCollections });
  const reveal = useReveal<HTMLElement>();
  const spotlight = useSpotlight<HTMLElement>();
  const magnetic = useMagnetic(3);

  const create = useMutation({
    mutationFn: () => createNoteWithFallback(api.createNote),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ["notes"] });
      nav(`/notes/${data.note.id}`);
    },
  });
  const createCollection = useMutation({
    mutationFn: (title: string) => api.createCollection({ title, kind: "note_set" }),
    onSuccess: (res: { collection: Collection }) => {
      setNewCollectionTitle("");
      setCollectionError("");
      qc.invalidateQueries({ queryKey: ["collections"] });
      nav(`/library/collections/${res.collection.id}`);
    },
    onError: (e: any) => setCollectionError(e?.message || "Could not create collection."),
  });
  const deleteCollection = useMutation({
    mutationFn: (id: string) => api.deleteCollection(id),
    onSuccess: () => {
      setCollectionError("");
      qc.invalidateQueries({ queryKey: ["collections"] });
      qc.invalidateQueries({ queryKey: ["noteCollections"] });
    },
    onError: (e: any) => setCollectionError(e?.message || "Could not delete collection."),
  });

  const createTag = useMutation({
    mutationFn: (name: string) => api.createTag({ name }),
    onSuccess: () => {
      setNewTagName("");
      setTagError("");
      qc.invalidateQueries({ queryKey: ["tags"] });
      qc.invalidateQueries({ queryKey: ["notes"] });
    },
    onError: (e: any) => setTagError(e?.message || "Could not create tag."),
  });
  const deleteTag = useMutation({
    mutationFn: (id: string) => api.deleteTag(id),
    onSuccess: (_d, id) => {
      setFilterTagIds((s) => s.filter((x) => x !== id));
      qc.invalidateQueries({ queryKey: ["tags"] });
      qc.invalidateQueries({ queryKey: ["notes"] });
    },
    onError: (e: any) => setTagError(e?.message || "Could not delete tag."),
  });

  const notes = useMemo(() => {
    const all = q.data?.notes ?? [];
    if (filterTagIds.length === 0) return all;
    const set = new Set(filterTagIds);
    return all.filter((n) => (n.tags ?? []).some((t) => set.has(t.id)));
  }, [q.data, filterTagIds]);

  const collections = (collectionsQ.data?.collections ?? []) as Collection[];

  function toggleFilter(id: string) {
    setFilterTagIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  }

  return (
    <div className="library-folio">
      <header
        ref={(el) => { (reveal.ref as any).current = el; (spotlight.ref as any).current = el; }}
        onMouseMove={spotlight.onMove}
        onMouseLeave={spotlight.onLeave}
        className={`library-masthead-folio editorial-reveal${reveal.visible ? " is-visible" : ""}`}
      >
        <div className="library-masthead-main">
          <p className="folio-ref meta">Folio II · Catalogue · Index A</p>
          <div className="library-masthead-rule" aria-hidden="true" />
          <div className="library-masthead-grid">
            <div className="library-masthead-copy">
              <p className="home-kicker">ARCHIVAL CATALOGUE / LIVING INDEX</p>
              <h1 className="library-title-folio">The archive,<br /><span className="library-title-dim">catalogued in full.</span></h1>
              <p className="library-lede-folio">Every live note — searchable, tagged, linked, and placed within curated divisions. Filter the index, open a record into the Reading Room, or assemble collections as working publications.</p>
            </div>
            <aside className="library-masthead-aside glass-surface" aria-label="Catalogue summary">
              <div className="library-aside-row"><span className="meta">Entries</span><strong>{q.data ? q.data.notes.length : "—"}</strong></div>
              <div className="library-aside-row"><span className="meta">Collections</span><strong>{collectionsQ.data ? collections.length : "—"}</strong></div>
              <div className="library-aside-row"><span className="meta">Tags</span><strong>{tagsQ.data ? tagsQ.data.tags.length : "—"}</strong></div>
              <div className="library-aside-actions">
                <button type="button" className="btn-aurora ripple-host" onMouseDown={(e) => rippleFromEvent(e)} onClick={() => setManageOpen((v) => !v)} aria-expanded={manageOpen}>Manage tags</button>
                <button ref={magnetic.ref as any} className="primary btn-beacon btn-acid-pulse magnetic-action ripple-host" onPointerMove={magnetic.onPointerMove as any} onPointerLeave={magnetic.onPointerLeave} onMouseDown={(e) => rippleFromEvent(e, true)} onClick={() => create.mutate()} disabled={create.isPending}>New note</button>
              </div>
              <p className="meta library-aside-ref">Ref. Ctrl/⌘ K · Search</p>
            </aside>
          </div>
        </div>
      </header>

      {create.isError && <div className="banner conflict">Could not create note: {(create.error as any)?.message}</div>}

      <div className="library-catalogue-layout">
        <section className="library-index-col" aria-label="Note index">
          <div className="catalogue-section-head">
            <div>
              <p className="folio-ref meta">Index B · Records</p>
              <h2 className="catalogue-section-title">Note index</h2>
            </div>
            <div className="catalogue-section-meta meta muted">
              {filterTagIds.length > 0 ? `${notes.length} shown / filtered` : q.data ? `${notes.length} live` : "—"}
            </div>
          </div>

          <section className="catalogue-filters" aria-label="Filters">
            <div className="catalogue-filters-head">
              <span className="meta">Filter / Tags</span>
              {filterTagIds.length > 0 ? <button type="button" className="btn-aurora" onClick={() => setFilterTagIds([])}>Clear filters</button> : null}
            </div>
            {tagsQ.isError && <div className="banner conflict" style={{ marginTop: "0.35rem" }}>Could not load tags.</div>}
            {tagsQ.data && tagsQ.data.tags.length > 0 && (
              <div className="catalogue-tag-row">
                {tagsQ.data.tags.map((t) => {
                  const active = filterTagIds.includes(t.id);
                  return (
                    <button key={t.id} type="button" aria-pressed={active} onClick={() => toggleFilter(t.id)} className={`filter-pill ripple-host${active ? " active living-chip is-active" : ""}`} onMouseDown={(e) => rippleFromEvent(e)}>{t.name}</button>
                  );
                })}
              </div>
            )}
            {tagsQ.data && tagsQ.data.tags.length === 0 && <p className="muted meta" style={{ margin: "0.35rem 0 0" }}>No tags yet.</p>}
          </section>

          {q.isLoading && <div className="status row"><span className="orbital-progress" aria-hidden="true" /> Loading notes…</div>}
          {q.isError && <div className="banner conflict">Error loading notes: {(q.error as any)?.message}</div>}
          {q.data && notes.length === 0 && (
            <div className="empty catalogue-empty">{filterTagIds.length > 0 ? "No notes match the selected tag(s)." : "No notes yet. Create your first note to begin."}</div>
          )}
          {q.data && notes.length > 0 && (
            <ol className={`catalogue-index-list list-reset stagger-grid${reveal.visible ? " is-visible" : ""}`} aria-label="Notes">
              {notes.map((n, i) => (
                <li key={n.id} className={`catalogue-entry editorial-reveal${reveal.visible ? " is-visible" : ""}`} style={staggerStyle(i)}>
                  <span className="catalogue-entry-no meta" aria-hidden="true">{pad(i + 1)}</span>
                  <div className="catalogue-entry-main">
                    <div className="catalogue-entry-headline">
                      <div className="catalogue-entry-titlewrap">
                        <span className="meta catalogue-entry-kind">{n.pinned ? "PINNED · LIVE" : "LIVE RECORD"} · v{n.version}</span>
                        <h3 className="catalogue-entry-title"><Link to={`/notes/${n.id}`}>{n.title || "Untitled"}</Link></h3>
                      </div>
                      {(n as any).cover_media_id ? (
                        <Link to={`/notes/${n.id}`} className="catalogue-entry-cover-link image-mask-reveal is-revealed" aria-hidden="true" tabIndex={-1}>
                          <img src={`/api/media/file/${(n as any).cover_media_id}`} alt="" className="catalogue-entry-cover" loading="lazy" />
                        </Link>
                      ) : null}
                    </div>
                    <p className="catalogue-entry-excerpt">{n.excerpt || <span className="muted">No excerpt</span>}</p>
                    {(n.tags?.length ?? 0) > 0 && (
                      <div className="catalogue-entry-tags">
                        {n.tags!.map((t) => <span key={t.id} className="meta home-tag living-chip">{t.name}</span>)}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>

        <aside className="library-divisions-col" aria-label="Collections and tag management">
          <section className="catalogue-division" aria-label="Collections">
            <div className="catalogue-section-head">
              <div>
                <p className="folio-ref meta">Index C · Divisions</p>
                <h2 className="catalogue-section-title">Collections</h2>
              </div>
              <span className="meta muted">note sets · curated order</span>
            </div>

            <div className="catalogue-create-row">
              <input value={newCollectionTitle} onChange={(e) => setNewCollectionTitle(e.target.value)} placeholder="New collection title" aria-label="New collection title" />
              <button type="button" className="primary btn-beacon ripple-host" onMouseDown={(e) => rippleFromEvent(e, true)} onClick={() => { if (newCollectionTitle.trim()) createCollection.mutate(newCollectionTitle); }} disabled={createCollection.isPending || !newCollectionTitle.trim()}>Create</button>
            </div>
            {collectionError && <div className="banner conflict" style={{ marginTop: "0.5rem" }}>{collectionError}</div>}
            {collectionsQ.isLoading && <div className="status row" style={{ marginTop: "0.5rem" }}><span className="orbital-progress" aria-hidden="true" /> Loading collections…</div>}
            {collectionsQ.isError && <div className="banner conflict" style={{ marginTop: "0.5rem" }}>Could not load collections.</div>}
            {collectionsQ.data && collections.length === 0 && <p className="muted" style={{ marginTop: "0.6rem" }}>No collections yet. Create one to curate notes.</p>}
            {collectionsQ.data && collections.length > 0 && (
              <ul className="catalogue-collections-list list-reset">
                {collections.map((c: Collection, idx) => (
                  <li key={c.id} className="catalogue-collection-entry">
                    <span className="catalogue-collection-ref meta" aria-hidden="true">C.{pad(idx + 1)}</span>
                    <div className="catalogue-collection-main">
                      <div className="catalogue-collection-head">
                        <div>
                          <div className="meta muted">{c.pinned ? "PINNED · " : ""}{c.visibleItemCount} live note{c.visibleItemCount === 1 ? "" : "s"}</div>
                          <h3 className="catalogue-collection-title"><Link to={`/library/collections/${c.id}`}>{c.title}</Link></h3>
                        </div>
                        <div className="catalogue-collection-actions">
                          <Link to={`/library/collections/${c.id}`} className="button-like btn-beacon">Open</Link>
                          <button type="button" className="danger ripple-host" onMouseDown={(e) => rippleFromEvent(e)} onClick={() => { if (confirm(`Delete collection “${c.title}”? Notes will not be deleted.`)) deleteCollection.mutate(c.id); }} disabled={deleteCollection.isPending}>Delete</button>
                        </div>
                      </div>
                      {c.description ? <p className="catalogue-collection-desc muted">{c.description}</p> : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {manageOpen && (
            <section className="catalogue-division catalogue-division--manage glass-surface" aria-label="Tag management">
              <div className="catalogue-section-head">
                <div>
                  <p className="folio-ref meta">Index D · Taxonomy</p>
                  <h2 className="catalogue-section-title">Manage tags</h2>
                </div>
              </div>
              <div className="catalogue-create-row">
                <input value={newTagName} onChange={(e) => setNewTagName(e.target.value)} placeholder="New tag name" aria-label="New tag name" />
                <button type="button" className="btn-beacon ripple-host" onMouseDown={(e) => rippleFromEvent(e)} onClick={() => { if (newTagName.trim()) createTag.mutate(newTagName); }} disabled={createTag.isPending || !newTagName.trim()}>Create tag</button>
              </div>
              {tagError && <div className="banner conflict" style={{ marginTop: "0.5rem" }}>{tagError}</div>}
              {tagsQ.isLoading && <div className="status row" style={{ marginTop: "0.5rem" }}><span className="orbital-progress" aria-hidden="true" /> Loading tags…</div>}
              {tagsQ.data && tagsQ.data.tags.length === 0 && <div className="muted" style={{ marginTop: "0.5rem" }}>No tags yet.</div>}
              {tagsQ.data && tagsQ.data.tags.length > 0 && (
                <div className="catalogue-tag-manage-list">
                  {tagsQ.data.tags.map((t) => (
                    <span key={t.id} className="meta library-tag-chip living-chip">
                      <span>{t.name}</span>
                      <button type="button" aria-label={`Delete tag ${t.name}`} title="Delete tag" onClick={() => { if (confirm(`Delete tag “${t.name}”? This removes it from all notes.`)) deleteTag.mutate(t.id); }} style={{ border: 0, background: "transparent", cursor: "pointer", padding: "0 0.1rem", color: "inherit" }}>×</button>
                    </span>
                  ))}
                </div>
              )}
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
