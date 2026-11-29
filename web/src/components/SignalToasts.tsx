import { useEffect, useState } from "react";

type Toast = { id: number; text: string; kind?: "ok" | "warn" | "error" | "info" };
let seq = 0;
let emitToast: ((t: Omit<Toast, "id">) => void) | null = null;

export function signalToast(text: string, kind: Toast["kind"] = "info") {
  emitToast?.({ text, kind });
  try {
    window.dispatchEvent(new CustomEvent("archive:toast", { detail: { text, kind } }));
  } catch {}
}

/** M5-D #22 Signal Toasts — accessible, restrained, reduced-motion aware. */
export function SignalToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  useEffect(() => {
    emitToast = (t) => {
      const id = ++seq;
      setToasts((s) => [...s.slice(-2), { ...t, id }]);
      window.setTimeout(() => setToasts((s) => s.filter((x) => x.id !== id)), 3200);
    };
    const onEvt = (e: Event) => {
      const d = (e as CustomEvent).detail as Omit<Toast, "id"> | undefined;
      if (d?.text) emitToast?.(d);
    };
    window.addEventListener("archive:toast", onEvt as EventListener);
    return () => { emitToast = null; window.removeEventListener("archive:toast", onEvt as EventListener); };
  }, []);
  return (
    <div className="signal-toast-region" aria-live="polite" aria-atomic="false">
      {toasts.map((t) => (
        <div key={t.id} className="signal-toast" data-kind={t.kind === "info" ? undefined : t.kind} role="status">
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
}
