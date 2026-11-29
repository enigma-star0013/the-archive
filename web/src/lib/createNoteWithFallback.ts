import type { Note } from "../types";

export type CreateNoteFn = (input: { title: string; body?: string }) => Promise<{ note: Note }>;

export interface CreateNoteWithFallbackOptions {
  baseTitle?: string;
  maxAttempts?: number;
  body?: string;
}

function isRetryableTitleConflict(err: any): boolean {
  if (!err || err.status !== 409) return false;
  return err.code === "alias_conflict" || err.code === "duplicate_title";
}

export function defaultUntitledCandidates(baseTitle = "Untitled note", maxAttempts = 20): string[] {
  const out: string[] = [];
  const limit = Math.max(1, Math.min(100, maxAttempts));
  for (let i = 0; i < limit; i++) {
    out.push(i === 0 ? baseTitle : `${baseTitle} ${i + 1}`);
  }
  return out;
}

/**
 * Bounded fallback for default "New note" creation only.
 * Retries only on authoritative backend 409 alias_conflict / duplicate_title.
 * Never retries unrelated errors. Never modifies existing data.
 */
export async function createNoteWithFallback(
  create: CreateNoteFn,
  opts: CreateNoteWithFallbackOptions = {},
): Promise<{ note: Note; titleUsed: string; attempts: number }> {
  const baseTitle = opts.baseTitle ?? "Untitled note";
  const maxAttempts = Math.max(1, Math.min(100, opts.maxAttempts ?? 20));
  const body = opts.body ?? "";
  let lastConflict: any = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const title = attempt === 1 ? baseTitle : `${baseTitle} ${attempt}`;
    try {
      const res = await create({ title, body });
      return { note: res.note, titleUsed: title, attempts: attempt };
    } catch (err: any) {
      if (isRetryableTitleConflict(err)) {
        lastConflict = err;
        continue;
      }
      throw err;
    }
  }

  const msg = lastConflict?.message || "Title conflicts prevented creating a new note.";
  const exhausted: any = new Error(
    `Could not create a new untitled note after ${maxAttempts} attempts: ${msg}`,
  );
  exhausted.status = 409;
  exhausted.code = "untitled_fallback_exhausted";
  exhausted.cause = lastConflict;
  throw exhausted;
}
