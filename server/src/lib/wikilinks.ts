export function normTitle(input: string): string {
  return (input || "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

export interface ExtractedLink {
  occurrence: number;
  rawTarget: string;
  targetNorm: string;
}

/** Extract [[...]] wikilinks in order of appearance. Trims inner text; skips empty. */
export function extractWikilinks(body: string): ExtractedLink[] {
  const out: ExtractedLink[] = [];
  if (!body) return out;
  const re = /\[\[([^\[\]\n\r]+?)\]\]/g;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(body)) !== null) {
    const raw = (m[1] ?? "").trim();
    if (!raw) continue;
    i += 1;
    out.push({ occurrence: i, rawTarget: raw, targetNorm: normTitle(raw) });
  }
  return out;
}
