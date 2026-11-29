// Package D: magic-byte + basic dimension/size validation (no unapproved deps).
// Allowed mimes align with existing media table CHECK: image/jpeg, image/png, image/webp.

export interface ImageInfo {
  mime: "image/jpeg" | "image/png" | "image/webp";
  ext: "jpg" | "png" | "webp";
  width: number | null;
  height: number | null;
}

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MiB
export const MAX_IMAGE_DIM = 8000; // px (width/height)

function u8(b: Uint8Array, i: number): number { const v = b[i]; return v === undefined ? 0 : v; }
function readU32BE(b: Uint8Array, o: number) { return ((u8(b,o) * 16777216) + ((u8(b,o+1) << 16) >>> 0) + (u8(b,o+2) << 8) + u8(b,o+3)) >>> 0; }
function readU32LE(b: Uint8Array, o: number) { return (u8(b,o) | (u8(b,o+1) << 8) | (u8(b,o+2) << 16) | ((u8(b,o+3) << 24) >>> 0)) >>> 0; }
function readU16LE(b: Uint8Array, o: number) { return u8(b,o) | (u8(b,o+1) << 8); }
function readU24BE(b: Uint8Array, o: number) { return (u8(b,o) << 16) | (u8(b,o+1) << 8) | u8(b,o+2); }

function pngDims(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 24) return null;
  if (u8(b,12) !== 0x49 || u8(b,13) !== 0x48 || u8(b,14) !== 0x44 || u8(b,15) !== 0x52) return null;
  return { width: readU32BE(b, 16), height: readU32BE(b, 20) };
}

function jpegDims(b: Uint8Array): { width: number; height: number } | null {
  let i = 2;
  while (i + 9 < b.length) {
    if (u8(b,i) !== 0xff) { i++; continue; }
    let marker = u8(b,i + 1);
    i += 2;
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0x01) continue;
    if (i + 2 > b.length) break;
    const len = (u8(b,i) << 8) | u8(b,i + 1);
    if (len < 2) break;
    const isSOF = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf);
    if (isSOF) {
      if (i + 7 > b.length) return null;
      const h = (u8(b,i + 3) << 8) | u8(b,i + 4);
      const w = (u8(b,i + 5) << 8) | u8(b,i + 6);
      return { width: w, height: h };
    }
    i += len;
  }
  return null;
}

function four(b: Uint8Array, o: number): string {
  return String.fromCharCode(u8(b,o), u8(b,o+1), u8(b,o+2), u8(b,o+3));
}

function webpDims(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 30) return null;
  if (four(b,0) !== "RIFF" || four(b,8) !== "WEBP") return null;
  let i = 12;
  while (i + 8 <= b.length) {
    const chunk = four(b,i);
    const size = readU32LE(b, i + 4);
    const data = i + 8;
    if (chunk === "VP8X") {
      if (data + 10 > b.length) return null;
      const w = 1 + readU24BE(b, data + 4);
      const h = 1 + readU24BE(b, data + 7);
      return { width: w, height: h };
    }
    if (chunk === "VP8 ") {
      const k = data + 3;
      if (k + 7 <= b.length && u8(b,k) === 0x9d && u8(b,k+1) === 0x01 && u8(b,k+2) === 0x2a) {
        const w = readU16LE(b, k + 3) & 0x3fff;
        const h = readU16LE(b, k + 5) & 0x3fff;
        return { width: w, height: h };
      }
      return null;
    }
    if (chunk === "VP8L") {
      if (data + 5 > b.length) return null;
      if (u8(b,data) !== 0x2f) return null;
      const bits = readU32LE(b, data + 1);
      const w = (bits & 0x3fff) + 1;
      const h = ((bits >>> 14) & 0x3fff) + 1;
      return { width: w, height: h };
    }
    i = data + size + (size % 2);
    if (size <= 0) break;
  }
  return null;
}

export function sniffImage(buf: Uint8Array): ImageInfo | null {
  if (buf.length >= 3 && u8(buf,0) === 0xff && u8(buf,1) === 0xd8 && u8(buf,2) === 0xff) {
    const d = jpegDims(buf);
    return { mime: "image/jpeg", ext: "jpg", width: d?.width ?? null, height: d?.height ?? null };
  }
  if (buf.length >= 8 && u8(buf,0) === 0x89 && u8(buf,1) === 0x50 && u8(buf,2) === 0x4e && u8(buf,3) === 0x47 && u8(buf,4) === 0x0d && u8(buf,5) === 0x0a && u8(buf,6) === 0x1a && u8(buf,7) === 0x0a) {
    const d = pngDims(buf);
    return { mime: "image/png", ext: "png", width: d?.width ?? null, height: d?.height ?? null };
  }
  if (buf.length >= 12 && u8(buf,0) === 0x52 && u8(buf,1) === 0x49 && u8(buf,2) === 0x46 && u8(buf,3) === 0x46 && u8(buf,8) === 0x57 && u8(buf,9) === 0x45 && u8(buf,10) === 0x42 && u8(buf,11) === 0x50) {
    const d = webpDims(buf);
    return { mime: "image/webp", ext: "webp", width: d?.width ?? null, height: d?.height ?? null };
  }
  return null;
}

export function validateImageBuffer(buf: Uint8Array): ImageInfo {
  if (buf.length <= 0) throw new Error("empty_image");
  if (buf.length > MAX_IMAGE_BYTES) throw new Error("image_too_large");
  const info = sniffImage(buf);
  if (!info) throw new Error("unsupported_or_invalid_image");
  if (info.width != null && (info.width <= 0 || info.width > MAX_IMAGE_DIM)) throw new Error("image_dimensions_invalid");
  if (info.height != null && (info.height <= 0 || info.height > MAX_IMAGE_DIM)) throw new Error("image_dimensions_invalid");
  return info;
}
