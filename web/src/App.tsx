import { useEffect, useMemo, useState } from "react";
import { NavLink, Route, Routes, useLocation } from "react-router";
import { HomePage } from "./pages/HomePage";
import { LibraryPage } from "./pages/LibraryPage";
import { EditorPage } from "./pages/EditorPage";
import { TrashPage } from "./pages/TrashPage";
import { CollectionDetailPage } from "./pages/CollectionDetailPage";
import { GraphPage } from "./pages/GraphPage";
import { CommandPalette } from "./components/CommandPalette";
import { ArchiveWordmark } from "./components/brand/ArchiveWordmark";
import { SignalToasts } from "./components/SignalToasts";
import { EnigmaHeroLab } from "./pages/lab/EnigmaHeroLab";

const NAV = [
  { to: "/", label: "Home", end: true, folio: "I", note: "Front page" },
  { to: "/library", label: "Library", end: false, folio: "II", note: "Catalogue" },
  { to: "/graph", label: "Graph", end: false, folio: "III", note: "Constellation" },
  { to: "/trash", label: "Trash", end: false, folio: "IV", note: "Records" },
];

function navClass({ isActive }: { isActive: boolean }) {
  return `folio-nav-link${isActive ? " active" : ""}`;
}

function ShellNav({ compact = false }: { compact?: boolean }) {
  return (
    <>
      {NAV.map((item) => (
        <NavLink key={item.to} to={item.to} end={item.end} className={navClass}>
          <span className="folio-nav-mark" aria-hidden="true">{item.folio}</span>
          <span className="folio-nav-label">{item.label}</span>
          {!compact ? <span className="folio-nav-note" aria-hidden="true">{item.note}</span> : null}
        </NavLink>
      ))}
    </>
  );
}

function weatherClass(pathname: string): string {
  if (pathname === "/" || pathname === "") return "weather-home";
  if (pathname.startsWith("/graph")) return "weather-graph";
  if (pathname.startsWith("/notes/")) return "weather-reading";
  if (pathname.startsWith("/trash")) return "weather-trash";
  if (pathname.startsWith("/library")) return "weather-library";
  return "weather-library";
}

function useMarginalia(pathname: string) {
  return useMemo(() => {
    if (pathname === "/" || pathname === "") {
      return {
        folio: "Folio I",
        running: "Opening Spread",
        title: "Marginalia",
        items: [
          { label: "Front matter", body: "The Enigma spread opens the publication: featured works, recent index, and curated divisions in sequence." },
          { label: "Movement", body: <>Continue below the portal into the lead features and catalogue index. Press <span className="meta">Ctrl/⌘ K</span> to search at any point.</> },
          { label: "Reading", body: "Select any entry to enter the codex reading room; the archive keeps its links, tags, and states intact." },
        ],
      };
    }
    if (pathname.startsWith("/library/collections/")) {
      return {
        folio: "Folio II · C",
        running: "Curated Division",
        title: "Division notes",
        items: [
          { label: "Curated set", body: "A hand-ordered division: catalogue reference, accession, and register belong to the collection, not the notes." },
          { label: "Integrity", body: "Reordering or removing from this division never deletes a note. Trashed members remain hidden until restored." },
          { label: "Navigate", body: "Open any entry to read; return to Library for the full index, tags, and all divisions." },
        ],
      };
    }
    if (pathname.startsWith("/library")) {
      return {
        folio: "Folio II",
        running: "Archival Catalogue",
        title: "Catalogue notes",
        items: [
          { label: "Index", body: "A numbered catalogue of live notes. Folio references and divisions orient without reducing entries to cards." },
          { label: "Refine", body: "Search, filter, and tag controls narrow the visible index; collections and tag management remain available here." },
          { label: "Find", body: <>Press <span className="meta">Ctrl/⌘ K</span> for global search across notes and context.</> },
        ],
      };
    }
    if (pathname.startsWith("/graph")) {
      return {
        folio: "Folio III",
        running: "Atlas of Relations",
        title: "Atlas legend",
        items: [
          { label: "Projection", body: "A bounded cartographic projection of notes and links. The canvas remains the primary instrument." },
          { label: "Instruments", body: "Use filters, focus, the accessible list, and the inspector as docked/glass instruments over the same graph data." },
          { label: "Traverse", body: "Select, focus neighborhood, or open a note to move between atlas and reading spread." },
        ],
      };
    }
    if (pathname.startsWith("/notes/")) {
      return {
        folio: "Folio R",
        running: "Codex Reading Spread",
        title: "Reader’s notes",
        items: [
          { label: "Measure", body: "A calm reading and writing surface: comfortable measure, clear hierarchy, and codex-style running references." },
          { label: "Integrity", body: "Autosave, drafts, conflict safety, wikilinks, backlinks, aliases, tags, collections, and tools remain intact." },
          { label: "Mark", body: <>Select text for the contextual dock. Press <span className="meta">Ctrl/⌘ K</span> to search without losing place.</> },
        ],
      };
    }
    if (pathname.startsWith("/trash")) {
      return {
        folio: "Folio IV",
        running: "Records & Recovery",
        title: "Recovery notes",
        items: [
          { label: "Ledger", body: "Trashed records remain recoverable here. Restore returns an entry to the live catalogue and its relations." },
          { label: "Caution", body: "Permanent deletion cannot be undone. Confirm deliberately before removing a record." },
          { label: "Absence", body: "An empty ledger is expected when no records await recovery." },
        ],
      };
    }
    return {
      folio: "Folio",
      running: "Archive",
      title: "Marginalia",
      items: [{ label: "Archive", body: "A local-first knowledge environment." }],
    };
  }, [pathname]);
}

function Marginalia({ pathname }: { pathname: string }) {
  const m = useMarginalia(pathname);
  return (
    <aside className="folio-marginalia" aria-label="Contextual marginalia">
      <div className="folio-marginalia-inner glass-surface">
        <div className="folio-marginalia-head">
          <p className="folio-marginalia-folio meta">{m.folio}</p>
          <p className="folio-marginalia-running">{m.running}</p>
          <h2 className="folio-marginalia-title">{m.title}</h2>
        </div>
        <div className="folio-marginalia-list">
          {m.items.map((it) => (
            <section key={it.label} className="folio-marginalia-item">
              <h3 className="folio-marginalia-label meta">{it.label}</h3>
              <p className="folio-marginalia-body">{it.body}</p>
            </section>
          ))}
        </div>
      </div>
    </aside>
  );
}

export function App() {
  const loc = useLocation();
  if (loc.pathname === "/__lab/enigma-hero") {
    return <EnigmaHeroLab />;
  }
  const isEditor = loc.pathname.startsWith("/notes/");
  const isHome = loc.pathname === "/" || loc.pathname === "";
  const [wiping, setWiping] = useState(false);
  const routeKey = loc.pathname.startsWith("/notes/") ? loc.pathname : loc.pathname || "root";

  useEffect(() => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (reduce) return;
    setWiping(true);
    const t = window.setTimeout(() => setWiping(false), 430);
    return () => window.clearTimeout(t);
  }, [routeKey]);

  const weather = weatherClass(loc.pathname);
  const wipeClass = `page-wipe-container${wiping ? " is-wiping" : ""}`;
  const routes = (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/library" element={<LibraryPage />} />
      <Route path="/library/collections/:id" element={<CollectionDetailPage />} />
      <Route path="/graph" element={<GraphPage />} />
      <Route path="/notes/:id" element={<EditorPage />} />
      <Route path="/trash" element={<TrashPage />} />
    </Routes>
  );

  return (
    <div className={`neo-shell folio-shell archive-weather ${weather}${isEditor ? " is-editor" : ""}`}>
      <header className="folio-index glass-surface" aria-label="Archive folio index">
        <div className="folio-index-top">
          <p className="folio-index-running meta" aria-hidden="true">THE ARCHIVE · FOLIO INDEX</p>
        </div>
        <nav className="folio-nav" aria-label="Primary">
          <ShellNav />
        </nav>
        <div className="folio-index-footer">
          <div className="folio-index-ref meta"><span>Ref.</span> <span>Ctrl/⌘ K</span></div>
          <div className="folio-index-note">local-first · Neo-Editorial · folio spread</div>
        </div>
      </header>

      <div className="folio-canvas">
        {isHome ? (
          <div className="home-canvas-brand" aria-label="THE ARCHIVE">
            <ArchiveWordmark />
          </div>
        ) : null}
        <div className="folio-mobile-bar glass-surface">
          <nav className="folio-mobile-nav" aria-label="Primary">
            <ShellNav compact />
          </nav>
        </div>

        <div className="folio-spread">
          {isHome ? (
            <main className={`folio-main folio-main--home ${wipeClass}`}>
              <div className="page-wipe-overlay" aria-hidden="true" />
              <div className="page-content" key={routeKey}>
                <HomePage />
              </div>
            </main>
          ) : (
            <main className={`folio-main folio-main--page neo-center-inner ${wipeClass}`}>
              <div className="page-wipe-overlay" aria-hidden="true" />
              <div className="page-content" key={routeKey}>
                {routes}
              </div>
            </main>
          )}

          <Marginalia pathname={loc.pathname} />
        </div>
      </div>

      <CommandPalette />
      <SignalToasts />
    </div>
  );
}
