// M0: Urdu-specific character coverage test for vendored Noto Nastaliq Urdu.
// Checks U+0679, U+0688, U+0691, U+06BA, U+06BE, U+06D2 are present in cmap.
// Pure Node, no dependencies.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const FONT = path.join(root, "assets", "fonts", "NotoNastaliqUrdu[wght].ttf");
const REQUIRED = [0x0679, 0x0688, 0x0691, 0x06BA, 0x06BE, 0x06D2];

function u16(buf, off) { return (buf[off] << 8) | buf[off + 1]; }
function u32(buf, off) { return (buf[off] * 0x1000000) + ((buf[off+1] << 16) | (buf[off+2] << 8) | buf[off+3]); }
function i16(buf, off) { const v = u16(buf, off); return v >= 0x8000 ? v - 0x10000 : v; }

function parseCmap(buf) {
  const numTables = u16(buf, 4);
  let cmapOff = 0;
  for (let i = 0; i < numTables; i++) {
    const o = 12 + i * 16;
    const tag = String.fromCharCode(buf[o], buf[o+1], buf[o+2], buf[o+3]);
    if (tag === "cmap") { cmapOff = u32(buf, o + 8); break; }
  }
  if (!cmapOff) throw new Error("No cmap table");
  const numSub = u16(buf, cmapOff + 2);
  const subs = [];
  for (let i = 0; i < numSub; i++) {
    const o = cmapOff + 4 + i * 8;
    subs.push({ platform: u16(buf, o), encoding: u16(buf, o + 2), offset: cmapOff + u32(buf, o + 4) });
  }
  // Prefer format 12 (Unicode full), else format 4.
  let chosen = subs.find(s => u16(buf, s.offset) === 12) || subs.find(s => u16(buf, s.offset) === 4);
  if (!chosen) throw new Error("No supported cmap subtable (format 4/12)");
  return { buf, offset: chosen.offset, format: u16(buf, chosen.offset) };
}

function hasCodepoint(cmap, cp) {
  const { buf, offset, format } = cmap;
  if (format === 12) {
    const nGroups = u32(buf, offset + 12);
    for (let i = 0; i < nGroups; i++) {
      const o = offset + 16 + i * 12;
      const start = u32(buf, o), end = u32(buf, o + 4);
      if (cp >= start && cp <= end) return true;
      if (start > cp) return false;
    }
    return false;
  }
  if (format === 4) {
    const segCount = u16(buf, offset + 6) / 2;
    const endCodes = offset + 14;
    const startCodes = endCodes + 2 + segCount * 2;
    const idDeltas = startCodes + segCount * 2;
    const idRangeOffsets = idDeltas + segCount * 2;
    for (let i = 0; i < segCount; i++) {
      const end = u16(buf, endCodes + i * 2);
      const start = u16(buf, startCodes + i * 2);
      if (cp < start) continue;
      if (cp > end) continue;
      const delta = i16(buf, idDeltas + i * 2);
      const ro = u16(buf, idRangeOffsets + i * 2);
      if (ro === 0) {
        return ((cp + delta) & 0xFFFF) !== 0;
      } else {
        const glyphOff = idRangeOffsets + i * 2 + ro + (cp - start) * 2;
        if (glyphOff >= buf.length - 1) return false;
        const glyph = u16(buf, glyphOff);
        return glyph !== 0;
      }
    }
    return false;
  }
  return false;
}

function hex(cp) { return "U+" + cp.toString(16).toUpperCase().padStart(4, "0"); }

const buf = fs.readFileSync(FONT);
const cmap = parseCmap(buf);
const results = REQUIRED.map(cp => ({ cp: hex(cp), present: hasCodepoint(cmap, cp) }));
const missing = results.filter(r => !r.present);
console.log("Font:", path.relative(root, FONT));
console.log("Cmap format:", cmap.format);
for (const r of results) console.log(`  ${r.cp}: ${r.present ? "OK" : "MISSING"}`);
if (missing.length) {
  console.error("FAIL: missing codepoints:", missing.map(m=>m.cp).join(", "));
  process.exit(1);
}
console.log("PASS: all required Urdu codepoints present.");
