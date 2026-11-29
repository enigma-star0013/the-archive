import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { ApiError, withTx, isUniqueViolation } from "../lib/http.ts";
import { nowIso } from "../lib/notes.ts";
import { validateImageBuffer, MAX_IMAGE_BYTES, MAX_IMAGE_DIM } from "../lib/imageValidate.ts";
import * as repo from "../repositories/mediaRepo.ts";
import * as notesRepo from "../repositories/notesRepo.ts";

function ensureDirs(mediaDir: string) {
  for (const d of ["staging", "quarantine", "cas"]) fs.mkdirSync(path.join(mediaDir, d), { recursive: true });
}
function quarantinePath(mediaDir: string, name: string) {
  return path.join(mediaDir, "quarantine", `${Date.now()}-${Math.random().toString(36).slice(2)}-${path.basename(name)}`);
}
function safeResolve(base: string, rel: string) {
  const t = path.resolve(base, rel);
  const b = path.resolve(base);
  if (t !== b && !t.startsWith(b + path.sep)) throw new ApiError(400, "bad_path", "Unsafe media path.");
  return t;
}

function targetRelPath(sha256: string, ext: string) {
  return `cas/${sha256.slice(0, 2)}/${sha256}.${ext}`;
}

export async function recoverMedia(db: DatabaseSync, mediaDir: string): Promise<{ recovered: number; quarantined: number; errors: string[] }> {
  ensureDirs(mediaDir);
  const errors: string[] = [];
  let recovered = 0;
  let quarantined = 0;
  const pending = repo.pendingJournals(db);
  for (const j of pending) {
    try {
      const stage = j.stage_path ? path.resolve(j.stage_path) : null;
      const targetRel = j.target_rel_path;
      const target = targetRel ? safeResolve(mediaDir, targetRel) : null;
      const existingBySha = j.sha256 ? repo.getBySha(db, j.sha256) : undefined;
      if (existingBySha && target && fs.existsSync(target)) {
        repo.updateJournalState(db, j.id, "deduped", "already committed", nowIso());
        if (stage && fs.existsSync(stage)) { try { fs.unlinkSync(stage); } catch {} }
        recovered++;
        continue;
      }
      if (j.state === "staged" && stage && fs.existsSync(stage) && targetRel && j.sha256) {
        // attempt to complete commit if DB row missing
        if (!repo.getBySha(db, j.sha256)) {
          // cannot safely reconstruct full media row here without details; quarantine stage
          const q = quarantinePath(mediaDir, stage);
          try { fs.renameSync(stage, q); } catch { fs.copyFileSync(stage, q); fs.unlinkSync(stage); }
          repo.updateJournalState(db, j.id, "quarantined", `recovery: incomplete staged file moved to quarantine`, nowIso());
          quarantined++;
        } else {
          repo.updateJournalState(db, j.id, "committed", "recovery: sha present", nowIso());
          try { fs.unlinkSync(stage); } catch {}
          recovered++;
        }
        continue;
      }
      if (stage && fs.existsSync(stage)) {
        const q = quarantinePath(mediaDir, stage);
        try { fs.renameSync(stage, q); } catch { try { fs.copyFileSync(stage, q); fs.unlinkSync(stage); } catch {} }
        quarantined++;
      }
      repo.updateJournalState(db, j.id, "quarantined", "recovery: unresolved pending journal", nowIso());
    } catch (e: any) {
      errors.push(`journal ${j.id}: ${e?.message ?? e}`);
      try { repo.updateJournalState(db, j.id, "failed", String(e?.message ?? e), nowIso()); } catch {}
    }
  }
  // quarantine stale staged files older than 24h with no journal reference? best-effort, conservative
  try {
    const staging = path.join(mediaDir, "staging");
    if (fs.existsSync(staging)) {
      const now = Date.now();
      for (const f of fs.readdirSync(staging)) {
        const fp = path.join(staging, f);
        try {
          const st = fs.statSync(fp);
          if (now - st.mtimeMs > 24 * 3600 * 1000) {
            const q = quarantinePath(mediaDir, fp);
            fs.renameSync(fp, q);
            quarantined++;
          }
        } catch {}
      }
    }
  } catch (e: any) { errors.push(`staging scan: ${e?.message ?? e}`); }
  return { recovered, quarantined, errors };
}

export function getMedia(db: DatabaseSync, id: string) {
  const row = repo.getById(db, id);
  if (!row) throw new ApiError(404, "media_not_found", "Media not found.");
  return row;
}

export function resolveFile(mediaDir: string, row: repo.MediaRow) {
  return safeResolve(mediaDir, row.rel_path);
}

export async function importNoteImage(db: DatabaseSync, mediaDir: string, input: { dataBase64: string; filename?: string; noteId?: string | null }): Promise<{ media: repo.MediaRow; deduped: boolean }> {
  ensureDirs(mediaDir);
  if (typeof input.dataBase64 !== "string" || input.dataBase64.length < 8) throw new ApiError(400, "invalid_image", "Image data is required.");
  // rough size guard before decode
  if (input.dataBase64.length > Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 1024) throw new ApiError(413, "image_too_large", `Image exceeds ${MAX_IMAGE_BYTES} bytes.`);
  let buf: Buffer;
  try { buf = Buffer.from(input.dataBase64.replace(/^data:[^;]+;base64,/, ""), "base64"); } catch { throw new ApiError(400, "invalid_image", "Invalid base64 image data."); }
  let info;
  try { info = validateImageBuffer(buf); } catch (e: any) {
    const code = String(e?.message || e);
    if (code === "image_too_large") throw new ApiError(413, "image_too_large", `Image exceeds ${MAX_IMAGE_BYTES} bytes.`);
    if (code === "image_dimensions_invalid") throw new ApiError(400, "image_dimensions_invalid", `Image dimensions must be valid and <= ${MAX_IMAGE_DIM}px.`);
    throw new ApiError(400, "invalid_image", "Unsupported or invalid image. Allowed: JPEG, PNG, WebP with valid headers.");
  }
  const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
  const existing = repo.getBySha(db, sha256);
  if (existing) {
    // dedupe: ensure file exists; if missing, restore from buf
    const target = safeResolve(mediaDir, existing.rel_path);
    if (!fs.existsSync(target)) {
      await fsp.mkdir(path.dirname(target), { recursive: true });
      await fsp.writeFile(target, buf);
    }
    return { media: existing, deduped: true };
  }

  const jid = crypto.randomUUID();
  const mid = crypto.randomUUID();
  const rel = targetRelPath(sha256, info.ext);
  const stage = path.join(mediaDir, "staging", `${jid}.${info.ext}`);
  const target = safeResolve(mediaDir, rel);
  const now = nowIso();
  await fsp.mkdir(path.dirname(stage), { recursive: true });
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await fsp.writeFile(stage, buf);

  repo.insertJournal(db, { id: jid, op: "import", state: "staged", media_id: mid, sha256, stage_path: stage, target_rel_path: rel, note_id: input.noteId ?? null, details: "", created_at: now, updated_at: now });
  try {
    // commit file then DB record in a transaction
    if (fs.existsSync(target)) {
      // race/dedupe safety
      const ex2 = repo.getBySha(db, sha256);
      if (ex2) { try { fs.unlinkSync(stage); } catch {} repo.updateJournalState(db, jid, "deduped", "race", nowIso()); return { media: ex2, deduped: true }; }
    }
    fs.renameSync(stage, target);
    const row: repo.MediaRow = { id: mid, kind: "note_image", rel_path: rel, mime: info.mime, bytes: buf.length, width: info.width, height: info.height, sha256, created_at: now };
    try {
      withTx(db, () => { repo.insert(db, row); });
    } catch (e) {
      if (isUniqueViolation(e)) {
        const ex2 = repo.getBySha(db, sha256);
        if (ex2) { repo.updateJournalState(db, jid, "deduped", "unique race", nowIso()); return { media: ex2, deduped: true }; }
      }
      throw e;
    }
    repo.updateJournalState(db, jid, "committed", "", nowIso());
    return { media: row, deduped: false };
  } catch (e: any) {
    // failure: keep/quarantine stage, do not leave partial DB state
    try { if (fs.existsSync(stage)) { const q = quarantinePath(mediaDir, stage); fs.renameSync(stage, q); } } catch {}
    try { repo.updateJournalState(db, jid, "failed", String(e?.message ?? e), nowIso()); } catch {}
    throw e instanceof ApiError ? e : new ApiError(500, "media_import_failed", "Could not import image.");
  }
}

export function setNoteCover(db: DatabaseSync, noteId: string, expectedVersion: number, coverMediaId: string | null) {
  return withTx(db, () => {
    const current = notesRepo.getById(db, noteId);
    if (!current) throw new ApiError(404, "note_not_found", "Note not found.");
    if (current.trashed_at) throw new ApiError(409, "note_trashed", "Cannot edit a trashed note. Restore it first.");
    if (current.version !== expectedVersion) throw new ApiError(409, "stale_version", `Stale version: expected ${expectedVersion}, current ${current.version}.`);
    if (coverMediaId) {
      const m = repo.getById(db, coverMediaId);
      if (!m) throw new ApiError(400, "media_not_found", "Cover image not found.");
    }
    const now = nowIso();
    db.prepare(`UPDATE notes SET cover_media_id=?, version=?, updated_at=? WHERE id=?`).run(coverMediaId, current.version + 1, now, noteId);
    const next = notesRepo.getById(db, noteId)!;
    return { note: next };
  });
}
