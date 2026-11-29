import { useEffect, useState } from "react";

type Marker = { id: string; text: string; top: number };

/** M5-D #26 Reading Spine — reflects actual scroll position; section markers from reliable headings. */
export function ReadingSpine({
  scrollEl,
  contentKey,
  label = "Reading progress",
}: {
  scrollEl: HTMLElement | null;
  contentKey: string;
  label?: string;
}) {
  const [progress, setProgress] = useState(0);
  const [markers, setMarkers] = useState<Marker[]>([]);
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    if (!scrollEl) return;
    const update = () => {
      const max = Math.max(1, scrollEl.scrollHeight - scrollEl.clientHeight);
      setProgress(Math.min(1, Math.max(0, scrollEl.scrollTop / max)));
      const headings = Array.from(scrollEl.querySelectorAll<HTMLElement>("h1,h2,h3")).filter((h) => (h.textContent || "").trim());
      const next: Marker[] = headings.map((h, i) => {
        if (!h.id) h.id = `spine-${i}-${Math.random().toString(36).slice(2, 7)}`;
        const hRect = h.getBoundingClientRect();
        const cRect = scrollEl.getBoundingClientRect();
        const top = (hRect.top - cRect.top + scrollEl.scrollTop) / Math.max(1, scrollEl.scrollHeight);
        return { id: h.id, text: (h.textContent || "").trim().slice(0, 48), top: Math.min(0.98, Math.max(0.02, top)) };
      });
      setMarkers(next);
      const y = scrollEl.scrollTop + 24;
      let cur: string | null = next[0]?.id ?? null;
      for (const h of headings) { if (h.offsetTop <= y) cur = h.id; }
      setActive(cur);
    };
    update();
    scrollEl.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(scrollEl);
    const mo = new MutationObserver(update);
    mo.observe(scrollEl, { childList: true, subtree: true, characterData: true });
    return () => { scrollEl.removeEventListener("scroll", update); ro.disconnect(); mo.disconnect(); };
  }, [scrollEl, contentKey]);

  if (!scrollEl) return null;
  return (
    <nav className="reading-spine" aria-label={label}>
      <div className="reading-spine-fill" style={{ height: `${Math.round(progress * 100)}%` }} />
      {markers.map((m) => (
        <button
          key={m.id}
          type="button"
          className="reading-spine-marker"
          style={{ top: `calc(${m.top * 100}% - 4px)` }}
          title={m.text}
          aria-label={`Jump to section: ${m.text}`}
          aria-current={active === m.id ? "true" : undefined}
          onClick={() => {
            const esc = (globalThis as any).CSS?.escape ? (globalThis as any).CSS.escape(m.id) : m.id.replace(/([ #;?%&,.+*~\':"!^$[\]()=>|/@])/g, '\\$1');
            const el = scrollEl.querySelector<HTMLElement>(`#${esc}`);
            if (el) {
              const behavior = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? "auto" : "smooth";
              el.scrollIntoView({ block: "start", behavior });
            }
          }}
        />
      ))}
    </nav>
  );
}
