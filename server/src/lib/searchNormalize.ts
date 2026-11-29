// M5-B: approved Arabic/Urdu search normalization hook (query == index parity).
// Scope is intentionally narrow: only the explicitly approved transformations.
// No blanket NFKC, no stemming/morphology, no transliteration, no fuzzy matching.
// English text and unlisted characters are not altered.
//
// Exact removals:
//   U+0640 tatweel
//   U+064B-U+0652, U+0653-U+0655, U+0656-U+065F, U+0670 harakat/diacritic marks
//   U+200C ZWNJ
// Exact mappings (1:1):
//   U+0622,U+0623,U+0625 -> U+0627 (alef variants)
//   U+0649 -> U+064A (alef maksura -> yeh)
//   U+0629 -> U+0647 (teh marbuta -> heh)

const REMOVED_MARKS = /[\u0640\u064B-\u0652\u0653-\u0655\u0656-\u065F\u0670\u200C]/g;

export function normalizeSearchText(input: string): string {
  if (input == null || input === "") return input ?? "";
  let s = String(input);
  s = s.replace(REMOVED_MARKS, "");
  s = s.replace(/[\u0622\u0623\u0625]/g, "\u0627");
  s = s.replace(/\u0649/g, "\u064A");
  s = s.replace(/\u0629/g, "\u0647");
  return s;
}

// Helper for snippet windowing: normalizes while mapping each normalized char
// index back to its original char index (for 1:1 mappings/removals only).
// Returns { norm, origIndex } where origIndex[i] is the original index of norm[i]
// and origIndex[norm.length] is input.length.
export function normalizeWithOrigIndexMap(input: string): { norm: string; origIndex: number[] } {
  const src = input ?? "";
  let norm = "";
  const origIndex: number[] = [];
  for (let i = 0; i < src.length; i++) {
    const ch = src[i] as string;
    if (REMOVED_MARKS.test(ch)) { REMOVED_MARKS.lastIndex = 0; continue; }
    REMOVED_MARKS.lastIndex = 0;
    let out = ch;
    if (ch === "\u0622" || ch === "\u0623" || ch === "\u0625") out = "\u0627";
    else if (ch === "\u0649") out = "\u064A";
    else if (ch === "\u0629") out = "\u0647";
    origIndex.push(i);
    norm += out;
  }
  origIndex.push(src.length);
  return { norm, origIndex };
}
