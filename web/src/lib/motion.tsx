import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from "react";

export function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!mq) return;
    const apply = () => setReduced(!!mq.matches);
    apply();
    mq.addEventListener?.("change", apply);
    return () => mq.removeEventListener?.("change", apply);
  }, []);
  return reduced;
}

export function useReveal<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) { setVisible(true); return; }
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { setVisible(true); io.disconnect(); break; }
    }, { threshold: 0.12 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return { ref, visible };
}

export function useSpotlight<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const onMove = (e: MouseEvent<T>) => {
    const el = ref.current;
    if (!el || window.matchMedia?.("(hover: none), (pointer: coarse)")?.matches) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--spot-x", `${e.clientX - r.left}px`);
    el.style.setProperty("--spot-y", `${e.clientY - r.top}px`);
    el.style.setProperty("--spot-o", "1");
  };
  const onLeave = () => { ref.current?.style.setProperty("--spot-o", "0"); };
  return { ref, onMove, onLeave };
}

export function rippleFromEvent(e: MouseEvent<HTMLElement>, lime = false) {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return;
  const host = e.currentTarget;
  const r = host.getBoundingClientRect();
  const size = Math.max(r.width, r.height) * 1.2;
  const span = document.createElement("span");
  span.className = `ripple${lime ? " ripple-lime" : ""}`;
  span.style.width = span.style.height = `${size}px`;
  span.style.left = `${e.clientX - r.left - size / 2}px`;
  span.style.top = `${e.clientY - r.top - size / 2}px`;
  host.appendChild(span);
  span.addEventListener("animationend", () => span.remove(), { once: true });
}

export function useMagnetic(strength = 4) {
  const ref = useRef<HTMLElement | null>(null);
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const el = ref.current;
    if (!el || window.matchMedia?.("(hover: none), (prefers-reduced-motion: reduce)")?.matches) return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
    const y = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
    el.style.transform = `translate(${x * strength}px, ${y * strength}px)`;
  };
  const onPointerLeave = () => { if (ref.current) ref.current.style.transform = ""; };
  return { ref, onPointerMove, onPointerLeave };
}

export const staggerStyle = (i: number): CSSProperties => ({ ["--stagger-i" as any]: i });
