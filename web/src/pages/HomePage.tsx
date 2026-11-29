import { useMemo } from "react";
import { Link, useNavigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { Note } from "../types";
import { createNoteWithFallback } from "../lib/createNoteWithFallback";
import { EnigmaHomeHero } from "../components/home/EnigmaHomeHero";
import { rippleFromEvent } from "../lib/motion";

export function HomePage() {
  const nav = useNavigate();
  const qc = useQueryClient();

  const notesQ = useQuery({ queryKey: ["notes"], queryFn: () => api.listNotes() });
  const tagsQ = useQuery({ queryKey: ["tags"], queryFn: api.listTags });
  const collectionsQ = useQuery({ queryKey: ["collections"], queryFn: api.listCollections });

  const create = useMutation({
    mutationFn: () => createNoteWithFallback(api.createNote),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ["notes"] });
      nav(`/notes/${res.note.id}`);
    },
  });

  const notes = notesQ.data?.notes ?? [];
  const allTags = tagsQ.data?.tags ?? [];
  const activeTags = allTags;
  const collections = collectionsQ.data?.collections ?? [];

  const featured = useMemo(() => notes.filter((n) => n.pinned).slice(0, 4), [notes]);
  const displayFeatured = featured.length > 0 ? featured : notes.slice(0, 3);
  const recent = notes.slice(0, 8);

  return (
    <div className="home-surface home-surface--editorial home-stage3">
      {/* Stage 3: A. Enigma opening spread (approved artwork exactly intact, static) */}
      <EnigmaHomeHero
        onNewNote={() => create.mutate()}
        creating={create.isPending}
        createError={create.isError ? ((create.error as any)?.message || "Could not create note") : null}
      />

      <div className="home-continuation" aria-label="Continuation into the archive">
        <p className="home-continuation-ref meta">Folio I · Continuation</p>
        <p className="home-continuation-lede">Featured works, recent entries, and curated divisions follow the opening spread — a sequence of folios within the same publication.</p>
        <span className="home-continuation-rule" aria-hidden="true" />
      </div>

      <div className="home-below home-below--folio neo-center-inner">
        <div className="home-editorial home-editorial--spread">
          <div className="home-editorial-main home-editorial-main--spread">
            <section className="home-feature home-feature--folio" aria-labelledby="featured-heading">
              <header className="home-feature-head home-feature-head--folio">
                <div className="home-feature-kickers">
                  <p className="home-section-kicker meta">Folio I.1 · Lead works</p>
                  <h2 id="featured-heading" className="home-feature-title home-feature-title--folio">Selected <span className="library-title-dim">entries</span></h2>
                </div>
                <p className="home-feature-note meta muted">{featured.length > 0 ? "Pinned to the front" : "Recent, until pinned"}</p>
              </header>
              {notesQ.isLoading && <p className="muted">Loading notes…</p>}
              {notesQ.isError && <p className="banner conflict" style={{ margin: 0 }}>Could not load notes.</p>}
              {!notesQ.isLoading && displayFeatured.length === 0 && (
                <div className="home-feature-empty">
                  <p className="muted" style={{ margin: 0 }}>No notes yet. Create one from the opening spread to begin the archive.</p>
                </div>
              )}
              <div className="home-feature-list home-feature-list--folio">
                {displayFeatured.map((n, i) => (
                  <FeaturedItem key={n.id} note={n} lead={i === 0} index={i} />
                ))}
              </div>
            </section>

            <aside className="home-index home-index--folio" aria-labelledby="recent-index-heading">
              <header className="home-index-head">
                <p className="home-section-kicker meta">Folio I.2 · Index</p>
                <div className="home-index-title-row">
                  <h2 id="recent-index-heading" className="home-index-title">Recent entries</h2>
                  <Link to="/library" className="meta home-index-link">Open library →</Link>
                </div>
              </header>
              <ol className="home-index-list">
                {notesQ.isLoading && <li className="muted home-index-empty">Loading…</li>}
                {!notesQ.isLoading && recent.length === 0 && <li className="muted home-index-empty">No entries yet.</li>}
                {recent.map((n, i) => (
                  <li key={n.id} className="home-index-item">
                    <span className="home-index-num meta">{String(i + 1).padStart(2, "0")}</span>
                    <Link to={`/notes/${n.id}`} className="home-index-link-title">{n.title || "Untitled"}</Link>
                    <span className="home-index-ver meta">v{n.version ?? 1}</span>
                  </li>
                ))}
              </ol>
            </aside>
          </div>

          <div className="home-support home-support--folio">
            <section className="home-support-block home-support-collections" aria-labelledby="home-collections-heading">
              <header className="home-support-head">
                <p className="home-section-kicker meta">Folio I.3 · Divisions</p>
                <div className="home-support-title-row">
                  <h3 id="home-collections-heading">Collections</h3>
                  <Link to="/library" className="meta home-index-link">Manage</Link>
                </div>
              </header>
              {collectionsQ.isLoading && <p className="muted home-support-empty">Loading…</p>}
              {!collectionsQ.isLoading && collections.length === 0 && <p className="muted home-support-empty">No collections yet. Curate divisions from the Library.</p>}
              <ul className="home-collection-list">
                {collections.slice(0, 8).map((c, i) => (
                  <li key={c.id} className="home-collection-item">
                    <span className="meta muted" style={{ marginRight: "0.35rem" }}>{String(i + 1).padStart(2, "0")}</span>
                    <Link to={`/library/collections/${c.id}`} className="home-collection-link">{c.title || "Untitled collection"}</Link>
                    <span className="meta muted">{c.visibleItemCount ?? 0}</span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="home-support-block home-support-tags" aria-labelledby="home-tags-heading">
              <header className="home-support-head">
                <p className="home-section-kicker meta">Register</p>
                <h3 id="home-tags-heading">Tags in use</h3>
              </header>
              {tagsQ.isLoading && <p className="muted home-support-empty">Loading…</p>}
              {!tagsQ.isLoading && activeTags.length === 0 && <p className="muted home-support-empty">No tags in use yet.</p>}
              <div className="home-tags-cloud">
                {activeTags.slice(0, 18).map((t) => (
                  <Link key={t.id} to={`/library?tag=${encodeURIComponent(t.name)}`} className="home-tag meta">{t.name}</Link>
                ))}
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}

function FeaturedItem({ note, lead, index }: { note: Note; lead: boolean; index: number }) {
  const coverUrl = note.cover_media_id ? `/api/media/file/${note.cover_media_id}` : null;
  return (
    <article className={`home-feature-item${lead ? " is-lead" : ""}`} style={{ animationDelay: `${index * 45}ms` }}>
      {coverUrl && (
        <Link to={`/notes/${note.id}`} className="home-feature-cover-wrap" aria-label={note.title || "Untitled"}>
          <img className="home-feature-cover" src={coverUrl} alt="" loading="lazy" />
        </Link>
      )}
      <div className="home-feature-body">
        <span className="home-feature-meta meta">{note.pinned ? "Pinned · Front matter" : "Recent"} · v{note.version ?? 1}</span>
        <h3 className="home-feature-item-title">
          <Link to={`/notes/${note.id}`}>{note.title || "Untitled"}</Link>
        </h3>
        <p className="home-feature-excerpt">{note.excerpt || "No excerpt yet."}</p>
        {(note.tags?.length ?? 0) > 0 && (
          <div className="home-feature-tags">
            {note.tags!.slice(0, 4).map((t) => (
              <Link key={t.id} to={`/library?tag=${encodeURIComponent(t.name)}`} className="home-tag meta" onMouseDown={(e) => rippleFromEvent(e as any)}>{t.name}</Link>
            ))}
          </div>
        )}
      </div>
    </article>
  );
}
