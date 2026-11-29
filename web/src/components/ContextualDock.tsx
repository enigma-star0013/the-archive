import { useEffect, useState } from "react";

type DockState = { x: number; y: number; text: string; source: "textarea" | "selection" } | null;

/** M5-D #27 The Contextual Dock — selection-aware, uses existing capabilities only. */
export function ContextualDock({
  textarea,
  renderedEl,
  enabled,
  onWrapWikilink,
  onCreateNoteFromSelection,
}: {
  textarea: HTMLTextAreaElement | null;
  renderedEl: HTMLElement | null;
  enabled: boolean;
  onWrapWikilink: (text: string) => void;
  onCreateNoteFromSelection: (text: string) => void;
}) {
  const [state, setState] = useState<DockState>(null);

  useEffect(() => {
    if (!enabled) { setState(null); return; }
    const hide = () => setState(null);
    const fromTextarea = () => {
      if (!textarea || document.activeElement !== textarea) return;
      const start = textarea.selectionStart ?? 0;
      const end = textarea.selectionEnd ?? 0;
      const text = textarea.value.slice(start, end).trim();
      if (text.length < 2 || text.length > 500) { setState(null); return; }
      const r = textarea.getBoundingClientRect();
      setState({ x: Math.min(window.innerWidth - 220, Math.max(12, r.left + 16)), y: Math.max(12, r.top - 46), text, source: "textarea" });
    };
    const fromSelection = () => {
      if (document.activeElement === textarea) return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !renderedEl || !sel.anchorNode || !renderedEl.contains(sel.anchorNode)) { if (state?.source === "selection") setState(null); return; }
      const text = sel.toString().trim();
      if (text.length < 2 || text.length > 500) { setState(null); return; }
      const range = sel.getRangeAt(0).getBoundingClientRect();
      if (!range.width && !range.height) return;
      setState({ x: Math.min(window.innerWidth - 220, Math.max(12, range.left)), y: Math.max(12, range.top - 46), text, source: "selection" });
    };
    const onDoc = () => { if (document.activeElement === textarea) fromTextarea(); else fromSelection(); };
    const onMouseDown = (e: MouseEvent) => { const t = e.target as HTMLElement; if (t?.closest?.(".contextual-dock")) return; window.setTimeout(onDoc, 0); };
    const onBlur = () => window.setTimeout(hide, 120);
    document.addEventListener("selectionchange", onDoc);
    textarea?.addEventListener("keyup", fromTextarea);
    textarea?.addEventListener("mouseup", fromTextarea);
    textarea?.addEventListener("blur", onBlur);
    document.addEventListener("mousedown", onMouseDown);
    return () => {
      document.removeEventListener("selectionchange", onDoc);
      document.removeEventListener("mousedown", onMouseDown);
      textarea?.removeEventListener("keyup", fromTextarea);
      textarea?.removeEventListener("mouseup", fromTextarea);
      textarea?.removeEventListener("blur", onBlur);
    };
  }, [textarea, renderedEl, enabled]);

  if (!state || !enabled) return null;
  return (
    <div className="contextual-dock" role="toolbar" aria-label="Selection actions" style={{ left: state.x, top: state.y }}>
      <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(state.text); } catch {} setState(null); }}>Copy</button>
      {state.source === "textarea" ? (
        <>
          <span className="dock-sep" aria-hidden="true" />
          <button type="button" onClick={() => { onWrapWikilink(state.text); setState(null); }}>Wikilink</button>
          <span className="dock-sep" aria-hidden="true" />
          <button type="button" onClick={() => { onCreateNoteFromSelection(state.text); setState(null); }}>New note</button>
        </>
      ) : null}
    </div>
  );
}
