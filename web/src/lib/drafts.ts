export interface Draft {
  noteId: string;
  baseVersion: number;
  title: string;
  body: string;
  savedAt: string;
}

const key = (id: string) => `the-archive:draft:${id}`;

export function loadDraft(noteId: string): Draft | null {
  try {
    const raw = localStorage.getItem(key(noteId));
    if (!raw) return null;
    const d = JSON.parse(raw);
    if (d && d.noteId === noteId && typeof d.baseVersion === "number") return d as Draft;
  } catch {}
  return null;
}

export function saveDraft(d: Draft) {
  try { localStorage.setItem(key(d.noteId), JSON.stringify(d)); } catch {}
}

export function clearDraft(noteId: string) {
  try { localStorage.removeItem(key(noteId)); } catch {}
}
