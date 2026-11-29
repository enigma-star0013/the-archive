import { useEffect, useMemo, useRef, useState, type WheelEvent } from "react";
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import type { GraphEdge, GraphNode } from "../types";

type Pos = { x: number; y: number };
type Props = {
  nodes: GraphNode[];
  edges: GraphEdge[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onOpen: (n: GraphNode) => void;
  focusId: string | null;
};

type SimNode = SimulationNodeDatum & GraphNode & { x: number; y: number };
type SimLink = SimulationLinkDatum<SimNode> & { edge: GraphEdge };

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967295;
}

// Deterministic initial layout (M5-C baseline) — used as stable d3-force seed.
function initialLayout(nodes: GraphNode[], edges: GraphEdge[], focusId: string | null, w: number, h: number): Map<string, Pos> {
  const pos = new Map<string, Pos>();
  const cx = w / 2, cy = h / 2;
  const byId = new Map(nodes.map(n => [n.id, n]));
  const ids = nodes.map(n => n.id);
  const direct = new Set<string>();
  if (focusId && byId.has(focusId)) {
    pos.set(focusId, { x: cx, y: cy });
    for (const e of edges) {
      if (e.source === focusId && byId.has(e.target)) direct.add(e.target);
      if (e.target === focusId && byId.has(e.source)) direct.add(e.source);
    }
  }
  const directArr = Array.from(direct).sort();
  const r1 = Math.min(w, h) * 0.22;
  directArr.forEach((id, i) => {
    const a = (i / Math.max(1, directArr.length)) * Math.PI * 2 - Math.PI / 2;
    pos.set(id, { x: cx + Math.cos(a) * r1, y: cy + Math.sin(a) * r1 });
  });
  const rest = ids.filter(id => !pos.has(id)).sort((a, b) => {
    const na = byId.get(a)!, nb = byId.get(b)!;
    const ga = na.type === "note" ? (na.pinned ? 0 : 1) : na.type === "book" ? 2 : 3;
    const gb = nb.type === "note" ? (nb.pinned ? 0 : 1) : nb.type === "book" ? 2 : 3;
    if (ga !== gb) return ga - gb;
    return a.localeCompare(b);
  });
  const ringSize = 24;
  rest.forEach((id, i) => {
    const ring = Math.floor(i / ringSize);
    const idx = i % ringSize;
    const count = Math.min(ringSize, rest.length - ring * ringSize);
    const r = Math.min(w, h) * (0.34 + ring * 0.11);
    const jitter = hash(id) * 0.4 - 0.2;
    const a = (idx / Math.max(1, count)) * Math.PI * 2 + jitter - Math.PI / 2;
    pos.set(id, { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  });
  return pos;
}

function nodeRadius(n: GraphNode, selected: boolean): number {
  let r = n.type === "book" ? 10 : n.type === "unresolved" ? 8 : 9;
  if (n.pinned) r += 2;
  if (selected) r += 2;
  return r;
}

function cssVar(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

export function GraphCanvas({ nodes, edges, selectedId, onSelect, onOpen, focusId }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 900, h: 520 });
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const drag = useRef<{ mode: "pan" | null; sx: number; sy: number; vx: number; vy: number; moved: boolean }>({ mode: null, sx: 0, sy: 0, vx: 0, vy: 0, moved: false });
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [positions, setPositions] = useState<Map<string, Pos>>(new Map());
  const raf = useRef<number | null>(null);
  const simRef = useRef<ReturnType<typeof forceSimulation<SimNode>> | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      if (r.width > 50 && r.height > 50) setSize({ w: Math.floor(r.width), h: Math.floor(r.height) });
    });
    ro.observe(el);
    const r = el.getBoundingClientRect();
    if (r.width > 50 && r.height > 50) setSize({ w: Math.floor(r.width), h: Math.floor(r.height) });
    return () => ro.disconnect();
  }, []);

  const byId = useMemo(() => new Map(nodes.map(n => [n.id, n])), [nodes]);
  const filteredFocus = focusId && byId.has(focusId) ? focusId : null;
  // M5-D #29 Constellation Focus — selected node + immediate existing neighbourhood; unrelated recede (not hidden).
  const focusSet = useMemo(() => {
    if (!selectedId) return null;
    const s = new Set<string>([selectedId]);
    for (const e of edges) if (e.source === selectedId || e.target === selectedId) { s.add(e.source); s.add(e.target); }
    return s;
  }, [selectedId, edges]);
  // M5-D #25 Traces of Thought — transient hover/focus illumination of existing relationships.
  const traceSet = useMemo(() => {
    if (!hoverId) return null;
    const s = new Set<string>([hoverId]);
    for (const e of edges) if (e.source === hoverId || e.target === hoverId) { s.add(e.source); s.add(e.target); }
    return s;
  }, [hoverId, edges]);

  // M5-D #23 The Knowledge Constellation: d3-force gentle settling, native Canvas retained.
  // Deterministic initialization from stable layout; reduced motion => bounded static settle.
  useEffect(() => {
    if (raf.current) cancelAnimationFrame(raf.current);
    simRef.current?.stop();
    if (nodes.length === 0) { setPositions(new Map()); return; }

    const init = initialLayout(nodes, edges, filteredFocus, size.w, size.h);
    const simNodes: SimNode[] = nodes.map(n => ({ ...n, ...(init.get(n.id) || { x: size.w / 2, y: size.h / 2 }) }));
    const nodeSet = new Set(simNodes.map(n => n.id));
    const simLinks: SimLink[] = edges
      .filter(e => nodeSet.has(e.source) && nodeSet.has(e.target))
      .map(e => ({ source: e.source, target: e.target, edge: e }));

    const sim = forceSimulation<SimNode>(simNodes)
      .force("link", forceLink<SimNode, SimLink>(simLinks).id(d => d.id).distance(l => l.edge.type === "wikilink" ? 72 : l.edge.type === "typed" ? 86 : l.edge.type === "similarity" ? 104 : 94).strength(0.18))
      .force("charge", forceManyBody().strength(nodes.length > 400 ? -18 : -28))
      .force("center", forceCenter(size.w / 2, size.h / 2).strength(0.03))
      .force("collide", forceCollide<SimNode>().radius(d => nodeRadius(d, false) + 8).strength(0.5))
      .alphaDecay(0.045)
      .velocityDecay(0.35);

    simRef.current = sim;
    const publish = () => setPositions(new Map(simNodes.map(n => [n.id, { x: n.x ?? size.w / 2, y: n.y ?? size.h / 2 }])));

    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (reduce) {
      sim.stop();
      for (let i = 0; i < 90; i++) sim.tick();
      publish();
      return () => sim.stop();
    }

    let frames = 0;
    const tick = () => {
      sim.tick();
      frames++;
      if (frames % 2 === 0 || sim.alpha() < 0.06) publish();
      if (sim.alpha() > 0.02 && frames < 180) raf.current = requestAnimationFrame(tick);
      else { sim.stop(); publish(); }
    };
    publish();
    raf.current = requestAnimationFrame(tick);
    return () => { if (raf.current) cancelAnimationFrame(raf.current); sim.stop(); };
  }, [nodes, edges, filteredFocus, size.w, size.h]);

  function toWorld(clientX: number, clientY: number): Pos {
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = (clientX - rect.left - view.x) / view.k;
    const y = (clientY - rect.top - view.y) / view.k;
    return { x, y };
  }
  function hit(x: number, y: number): string | null {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      const p = positions.get(n.id); if (!p) continue;
      const r = nodeRadius(n, n.id === selectedId) + 4 / view.k;
      if ((x - p.x) ** 2 + (y - p.y) ** 2 <= r * r) return n.id;
    }
    return null;
  }

  useEffect(() => {
    const c = canvasRef.current; if (!c) return;
    const ctx = c.getContext("2d"); if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.floor(size.w * dpr); c.height = Math.floor(size.h * dpr);
    c.style.width = `${size.w}px`; c.style.height = `${size.h}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    ctx.fillStyle = cssVar("--ink", "#171923");
    ctx.fillRect(0, 0, size.w, size.h);
    // subtle constellation atmosphere
    const g = ctx.createRadialGradient(size.w * 0.65, size.h * 0.35, 10, size.w * 0.65, size.h * 0.35, Math.max(size.w, size.h) * 0.55);
    g.addColorStop(0, "rgba(77,163,255,0.08)");
    g.addColorStop(1, "rgba(23,25,35,0)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, size.w, size.h);

    ctx.save();
    ctx.translate(view.x, view.y);
    ctx.scale(view.k, view.k);

    const ink = cssVar("--ink", "#171923");
    const ivory = cssVar("--ivory", "#EDE8DC"); // wikilink (approved "thin ivory")
    const sage = cssVar("--sage", "#7ED4A6"); // typed (approved "sage")
    const slate = cssVar("--cobalt-blue", "#769EDB"); // book-note (approved "slate-blue")
    const lilac = cssVar("--electric-lilac", "#9B8CFF");
    const unresolvedCol = cssVar("--signal-coral", "#FF795E");
    const text = cssVar("--text", "#EDE8DC");
    const electric = cssVar("--electric-blue", "#4DA3FF");

    // Edges (semantics preserved). #25 traces + #29 constellation focus.
    for (const e of edges) {
      const a = positions.get(e.source), b = positions.get(e.target);
      if (!a || !b) continue;
      const inFocus = !focusSet || (focusSet.has(e.source) && focusSet.has(e.target));
      const inTrace = !!traceSet && (traceSet.has(e.source) || traceSet.has(e.target)) && (e.source === hoverId || e.target === hoverId);
      ctx.save();
      if (e.type === "wikilink") {
        ctx.strokeStyle = inTrace ? electric : ivory; ctx.lineWidth = (inTrace ? 1.6 : 1) / view.k; ctx.globalAlpha = inFocus ? (inTrace ? 0.9 : 0.55) : 0.1; ctx.setLineDash([]);
      } else if (e.type === "typed") {
        ctx.strokeStyle = sage; ctx.lineWidth = (inTrace ? 2.4 : 1.8) / view.k; ctx.globalAlpha = inFocus ? (inTrace ? 0.95 : 0.75) : 0.12; ctx.setLineDash([]);
      } else if (e.type === "similarity") {
        // Content-similarity: lilac, fine dotted — inferred, not explicit.
        ctx.strokeStyle = lilac; ctx.lineWidth = (inTrace ? 1.8 : 1.1) / view.k; ctx.globalAlpha = inFocus ? (inTrace ? 0.85 : 0.45) : 0.08; ctx.setLineDash([2 / view.k, 3 / view.k]);
      } else { // book_note
        ctx.strokeStyle = slate; ctx.lineWidth = (inTrace ? 1.9 : 1.4) / view.k; ctx.globalAlpha = inFocus ? (inTrace ? 0.95 : 0.75) : 0.12; ctx.setLineDash([4 / view.k, 3 / view.k]);
      }
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      if (e.type === "typed" && inFocus) {
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        const targetNode = byId.get(e.target);
        const br = targetNode ? nodeRadius(targetNode, e.target === selectedId) + 2 : 8;
        const tx = b.x - Math.cos(ang) * br, ty = b.y - Math.sin(ang) * br;
        const as = 8 / view.k;
        ctx.setLineDash([]); ctx.fillStyle = sage; ctx.globalAlpha = inTrace ? 0.95 : 0.85;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(tx - Math.cos(ang - 0.4) * as, ty - Math.sin(ang - 0.4) * as);
        ctx.lineTo(tx - Math.cos(ang + 0.4) * as, ty - Math.sin(ang + 0.4) * as);
        ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    }

    // Nodes (luminous constellation treatment)
    for (const n of nodes) {
      const p = positions.get(n.id); if (!p) continue;
      const sel = n.id === selectedId;
      const hov = n.id === hoverId;
      const inFocus = !focusSet || focusSet.has(n.id);
      const inTrace = !!traceSet && traceSet.has(n.id);
      const r = nodeRadius(n, sel);
      ctx.save();
      let fill = lilac;
      let stroke = "rgba(241,235,221,0.25)";
      if (n.type === "book") { fill = slate; }
      if (n.type === "unresolved") { fill = unresolvedCol; }
      if (n.type === "note" && n.pinned) stroke = cssVar("--acid-lime", "#D8F36A");
      if (sel) { stroke = cssVar("--acid-lime", "#D8F36A"); ctx.shadowColor = electric; ctx.shadowBlur = 14 / view.k; }
      else if (inTrace) { stroke = electric; ctx.shadowColor = electric; ctx.shadowBlur = 10 / view.k; }
      else if (hov) { stroke = text; ctx.shadowColor = electric; ctx.shadowBlur = 8 / view.k; }
      const baseAlpha = n.type === "unresolved" ? 0.58 : 0.92;
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = fill; ctx.globalAlpha = inFocus ? (inTrace && !sel ? Math.min(1, baseAlpha + 0.08) : baseAlpha) : baseAlpha * 0.22; ctx.fill();
      // luminous core (kept visible but subdued when receded)
      ctx.globalAlpha = inFocus ? 0.22 : 0.06; ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(p.x - r * 0.2, p.y - r * 0.25, Math.max(1.2, r * 0.28), 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = inFocus ? 1 : 0.28; ctx.lineWidth = (sel ? 2 : 1) / view.k; ctx.strokeStyle = stroke; ctx.stroke();
      if (n.type === "book") {
        ctx.strokeStyle = ink; ctx.globalAlpha = inFocus ? 0.5 : 0.12; ctx.lineWidth = 1 / view.k;
        ctx.beginPath(); ctx.moveTo(p.x, p.y - r*0.55); ctx.lineTo(p.x + r*0.45, p.y); ctx.lineTo(p.x, p.y + r*0.55); ctx.lineTo(p.x - r*0.45, p.y); ctx.closePath(); ctx.stroke();
      }
      const showLabel = sel || hov || inTrace || (inFocus && view.k >= 0.85) || (inFocus && nodes.length <= 80);
      if (showLabel) {
        ctx.font = `${Math.max(10, 11 / Math.min(view.k, 1.4))}px "Space Grotesk", sans-serif`;
        ctx.fillStyle = text; ctx.globalAlpha = inFocus ? 1 : 0.35; ctx.textAlign = "center"; ctx.textBaseline = "top";
        const label = (n.label || "").slice(0, 36);
        ctx.fillText(label, p.x, p.y + r + 4 / view.k);
      }
      ctx.restore();
    }
    ctx.restore();
  }, [nodes, edges, positions, view, size, selectedId, hoverId, byId, focusSet, traceSet]);

  function onWheel(e: WheelEvent) {
    e.preventDefault();
    const rect = canvasRef.current!.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    const factor = Math.exp(-e.deltaY * 0.0015);
    setView(v => {
      const nk = Math.min(4, Math.max(0.15, v.k * factor));
      const wx = (mx - v.x) / v.k, wy = (my - v.y) / v.k;
      return { k: nk, x: mx - wx * nk, y: my - wy * nk };
    });
  }

  return (
    <div ref={wrapRef} style={{ position: "relative", minHeight: 320, height: "100%", overflow: "hidden", background: "var(--ink)" }}>
      <div style={{ position: "absolute", top: 8, right: 8, display: "flex", gap: 6, zIndex: 2 }}>
        <button className="btn ripple-host" type="button" onClick={() => setView(v => ({ ...v, k: Math.min(4, v.k * 1.2) }))} aria-label="Zoom in">+</button>
        <button className="btn ripple-host" type="button" onClick={() => setView(v => ({ ...v, k: Math.max(0.15, v.k / 1.2) }))} aria-label="Zoom out">−</button>
        <button className="btn btn-aurora" type="button" onClick={() => setView({ x: 0, y: 0, k: 1 })} aria-label="Reset view">Reset</button>
      </div>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="Knowledge graph canvas, The Knowledge Constellation. Use the accessible list below for keyboard navigation."
        tabIndex={0}
        onWheel={onWheel}
        onMouseDown={(e) => {
          const p = toWorld(e.clientX, e.clientY);
          const id = hit(p.x, p.y);
          drag.current = { mode: "pan", sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false };
          if (id) onSelect(id);
        }}
        onMouseMove={(e) => {
          if (drag.current.mode === "pan") {
            const dx = e.clientX - drag.current.sx, dy = e.clientY - drag.current.sy;
            if (Math.abs(dx) + Math.abs(dy) > 3) drag.current.moved = true;
            setView(v => ({ ...v, x: drag.current.vx + dx, y: drag.current.vy + dy }));
          }
          const p = toWorld(e.clientX, e.clientY);
          setHoverId(hit(p.x, p.y));
        }}
        onMouseUp={() => { drag.current.mode = null; }}
        onMouseLeave={() => { drag.current.mode = null; setHoverId(null); }}
        onDoubleClick={(e) => {
          const p = toWorld(e.clientX, e.clientY);
          const id = hit(p.x, p.y);
          if (id) { const n = byId.get(id); if (n) onOpen(n); }
        }}
        style={{ display: "block", width: "100%", height: "100%", minHeight: 320, cursor: hoverId ? "pointer" : "grab" }}
      />
      <div className="muted graph-focus-hint" style={{ position: "absolute", left: 8, bottom: 8, fontSize: 12, pointerEvents: "none", maxWidth: "72%" }}>
        Constellation: gentle force-settled layout · dotted lilac edges are content-similarity (hover to trace shared keywords) · select focuses immediate neighborhood · keyboard list below.
      </div>
    </div>
  );
}
