import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import type { SearchResult } from "../types";

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function isEditableTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  if (el.isContentEditable) return true;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

export function CommandPalette() {
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [archived, setArchived] = useState<"exclude" | "include" | "only">("exclude");
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [language, setLanguage] = useState("");
  const [active, setActive] = useState(0);
  const prevFocus = useRef<HTMLElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const uid = useId();
  const listboxId = `${uid}-listbox`;
  const titleId = `${uid}-title`;
  const liveId = `${uid}-live`;

  const dq = useDebounced(q.trim(), 200);
  const searchEnabled = open && dq.length >= 1;

  const search = useQuery({
    queryKey: ["search", dq, archived, pinnedOnly, language],
    queryFn: () => api.search({ q: dq, archived, pinned: pinnedOnly ? "only" : undefined, language: language.trim() || undefined, limit: 20 }),
    enabled: searchEnabled,
    staleTime: 5000,
    retry: false,
  });

  const results: SearchResult[] = search.data?.results ?? [];

  const close = useCallback(() => {
    setOpen(false);
    setQ("");
    setActive(0);
    setArchived("exclude");
    setPinnedOnly(false);
    setLanguage("");
    if (prevFocus.current && document.contains(prevFocus.current)) {
      prevFocus.current.focus();
    }
  }, []);

  const openPalette = useCallback(() => {
    prevFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpen(true);
    setActive(0);
  }, []);

  const selectResult = useCallback((r: SearchResult) => {
    nav(`/notes/${r.note_id}`);
    close();
  }, [nav, close]);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => inputRef.current?.focus(), 0);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    setActive(0);
  }, [dq, archived, pinnedOnly, language, results.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && (e.key === "k" || e.key === "K")) {
        if (isEditableTarget(e.target) && open) {
          // allow toggle even in editable if already open? be conservative: still toggle
        }
        e.preventDefault();
        if (open) close(); else openPalette();
        return;
      }
      if (!open) return;
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (results.length > 0) setActive((i) => (i + 1) % results.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        if (results.length > 0) setActive((i) => (i - 1 + results.length) % results.length);
        return;
      }
      if (e.key === "Home" && results.length > 0) {
        e.preventDefault(); setActive(0); return;
      }
      if (e.key === "End" && results.length > 0) {
        e.preventDefault(); setActive(results.length - 1); return;
      }
      if (e.key === "Enter" && results.length > 0) {
        e.preventDefault();
        const r = results[Math.min(active, results.length - 1)];
        if (r) selectResult(r);
        return;
      }
      if (e.key === "Tab") {
        const root = dialogRef.current;
        if (!root) return;
        const focusables = Array.from(root.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
          .filter((el) => !el.hasAttribute("disabled"));
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close, openPalette, results, active, selectResult]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(`[data-idx="${active}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const activeId = results.length > 0 ? `${uid}-opt-${Math.min(active, results.length - 1)}` : undefined;
  const statusText = !searchEnabled ? "Type to search notes." :
    search.isLoading ? "Searching…" :
    search.isError ? `Search error: ${(search.error as any)?.message ?? "unknown"}` :
    ` ${results.length} of ${search.data?.total ?? 0} result${(search.data?.total ?? 0) === 1 ? "" : "s"}.`;

  if (!open) return null;

  return (
    <div className="palette-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div
        ref={dialogRef}
        className="palette-dialog palette-bloom"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 id={titleId} className="palette-title">Search notes</h2>
        <label className="palette-label" htmlFor={`${uid}-q`}>Search</label>
        <input
          ref={inputRef}
          id={`${uid}-q`}
          className="palette-input"
          type="search"
          role="combobox"
          aria-expanded="true"
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          placeholder="Search notes…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoComplete="off"
        />
        <div className="palette-filters expanding-menu-root" aria-label="Search filters">
          <label className="palette-filter">
            <span>Archived</span>
            <select value={archived} onChange={(e) => setArchived(e.target.value as any)} aria-label="Archived filter" className="input">
              <option value="exclude">Exclude</option>
              <option value="include">Include</option>
              <option value="only">Only</option>
            </select>
          </label>
          <label className="palette-filter palette-check">
            <input type="checkbox" checked={pinnedOnly} onChange={(e) => setPinnedOnly(e.target.checked)} />
            <span>Pinned only</span>
          </label>
          <label className="palette-filter">
            <span>Language</span>
            <input type="text" value={language} onChange={(e) => setLanguage(e.target.value)} placeholder="e.g. en" aria-label="Language filter" className="palette-lang input" />
          </label>
        </div>
        <div id={liveId} className="palette-live" aria-live="polite">{statusText}</div>
        {searchEnabled && search.isError && (
          <div className="banner conflict" style={{ margin: "0.5rem 0" }}>Could not search: {(search.error as any)?.message}</div>
        )}
        {searchEnabled && !search.isLoading && !search.isError && results.length === 0 && (
          <div className="palette-empty">No results.</div>
        )}
        <ul ref={listRef} id={listboxId} role="listbox" className="palette-results" aria-label="Search results">
          {results.map((r, i) => (
            <li
              key={r.note_id}
              id={`${uid}-opt-${i}`}
              role="option"
              aria-selected={i === active}
              data-idx={i}
              className={`palette-result${i === active ? " active" : ""}`}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => { e.preventDefault(); selectResult(r); }}
            >
              <div className="palette-result-title">{r.title || "Untitled"}</div>
              <div className="palette-result-snippet">{r.snippet}</div>
              <div className="palette-result-meta muted">{new Date(r.updated_at).toLocaleString()}{r.pinned ? " · pinned" : ""}{r.archived ? " · archived" : ""}</div>
            </li>
          ))}
        </ul>
        <div className="palette-hint muted">↑↓ navigate · Enter open · Esc close</div>
      </div>
    </div>
  );
}
