import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router";
import { api } from "../api";
import { MarkdownView } from "../components/MarkdownView";
import { ReadingSpine } from "../components/ReadingSpine";
import { ContextualDock } from "../components/ContextualDock";
import { clearDraft, loadDraft, saveDraft } from "../lib/drafts";
import { signalToast } from "../components/SignalToasts";

type SaveState = "idle" | "dirty" | "saving" | "saved" | "error" | "conflict";
type EditorMode = "write" | "source" | "preview";

function insertAround(textarea: HTMLTextAreaElement, before: string, after = "", placeholder = "") {
  const start = textarea.selectionStart ?? 0;
  const end = textarea.selectionEnd ?? 0;
  const value = textarea.value;
  const selected = value.slice(start, end) || placeholder;
  const next = value.slice(0, start) + before + selected + after + value.slice(end);
  const selStart = start + before.length;
  const selEnd = selStart + selected.length;
  return { next, selStart, selEnd };
}
function insertPrefix(textarea: HTMLTextAreaElement, prefix: string) {
  const start = textarea.selectionStart ?? 0;
  const end = textarea.selectionEnd ?? 0;
  const value = textarea.value;
  const lineStart = value.lastIndexOf("\n", start - 1) + 1;
  const block = value.slice(lineStart, end);
  const nextBlock = block.split("\n").map((l) => (l.startsWith(prefix) ? l : prefix + l)).join("\n");
  const next = value.slice(0, lineStart) + nextBlock + value.slice(end);
  return { next, selStart: lineStart, selEnd: lineStart + nextBlock.length };
}

export function EditorPage() {
  const { id = "" } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["note", id], queryFn: () => api.getNote(id), enabled: !!id });

  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [pinned, setPinned] = useState(false);
  const [mode, setMode] = useState<EditorMode>("write");
  const [serverVersion, setServerVersion] = useState<number | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [message, setMessage] = useState("");
  const [conflict, setConflict] = useState<string | null>(null);
  const [draftNotice, setDraftNotice] = useState<string | null>(null);

  const timer = useRef<number | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const [taEl, setTaEl] = useState<HTMLTextAreaElement | null>(null);
  const [renderedEl, setRenderedEl] = useState<HTMLDivElement | null>(null);
  const [temporalOpen, setTemporalOpen] = useState(false);
  const latest = useRef({ title, body, pinned, serverVersion, conflict });
  latest.current = { title, body, pinned, serverVersion, conflict };
  const initialized = useRef(false);

  // tag UI (M4)
  const allTagsQ = useQuery({ queryKey: ["tags"], queryFn: api.listTags, enabled: !!id });
  const [tagPick, setTagPick] = useState("");
  const [newTagName, setNewTagName] = useState("");
  const [tagMsg, setTagMsg] = useState("");
  const imgInputRef = useRef<HTMLInputElement | null>(null);
  const [imgMsg, setImgMsg] = useState("");
  const [coverBusy, setCoverBusy] = useState(false);
  const coverInputRef = useRef<HTMLInputElement | null>(null);
  const addTag = useMutation({
    mutationFn: (tagId: string) => api.addNoteTag(id!, tagId),
    onSuccess: (res) => { setTagMsg(""); setTagPick(""); qc.setQueryData(["note", id], (old: any) => old?.note ? { note: { ...old.note, tags: res.tags } } : old); qc.invalidateQueries({ queryKey: ["notes"] }); },
    onError: (e: any) => setTagMsg(e?.message || "Could not add tag."),
  });
  const removeTag = useMutation({
    mutationFn: (tagId: string) => api.removeNoteTag(id!, tagId),
    onSuccess: (res) => { setTagMsg(""); qc.setQueryData(["note", id], (old: any) => old?.note ? { note: { ...old.note, tags: res.tags } } : old); qc.invalidateQueries({ queryKey: ["notes"] }); },
    onError: (e: any) => setTagMsg(e?.message || "Could not remove tag."),
  });
  const createAndAddTag = useMutation({
    mutationFn: async (name: string) => { const t = await api.createTag({ name }); await api.addNoteTag(id!, t.tag.id); return api.getNoteTags(id!); },
    onSuccess: (res) => { setTagMsg(""); setNewTagName(""); qc.invalidateQueries({ queryKey: ["tags"] }); qc.setQueryData(["note", id], (old: any) => old?.note ? { note: { ...old.note, tags: res.tags } } : old); qc.invalidateQueries({ queryKey: ["notes"] }); },
    onError: (e: any) => setTagMsg(e?.message || "Could not create/add tag."),
  });

  // Collections picker (M4 completion) — membership only; never mutates note content/version/autosave.
  const [collectionPick, setCollectionPick] = useState("");
  const [collectionMsg, setCollectionMsg] = useState("");
  const noteCollectionsQ = useQuery({ queryKey: ["noteCollections", id], queryFn: () => api.listNoteCollections(id!), enabled: !!id });
  const addToCollection = useMutation({
    mutationFn: (collectionId: string) => api.addCollectionItem(collectionId, id!),
    onSuccess: () => { setCollectionMsg(""); setCollectionPick(""); qc.invalidateQueries({ queryKey: ["noteCollections", id] }); qc.invalidateQueries({ queryKey: ["collections"] }); qc.invalidateQueries({ queryKey: ["collection"] }); },
    onError: (e: any) => setCollectionMsg(e?.message || "Could not add to collection."),
  });
  const removeFromCollection = useMutation({
    mutationFn: (collectionId: string) => api.removeCollectionItem(collectionId, id!),
    onSuccess: () => { setCollectionMsg(""); qc.invalidateQueries({ queryKey: ["noteCollections", id] }); qc.invalidateQueries({ queryKey: ["collections"] }); qc.invalidateQueries({ queryKey: ["collection"] }); },
    onError: (e: any) => setCollectionMsg(e?.message || "Could not remove from collection."),
  });

  const trash = useMutation({
    mutationFn: () => api.trashNote(id),
    onSuccess: () => { clearDraft(id); qc.invalidateQueries({ queryKey: ["notes"] }); qc.invalidateQueries({ queryKey: ["trash"] }); nav("/library"); },
  });

  useEffect(() => {
    initialized.current = false;
    setConflict(null); setDraftNotice(null); setSaveState("idle"); setMessage("");
  }, [id]);

  useEffect(() => {
    const note = q.data?.note;
    if (!note || initialized.current) return;
    initialized.current = true;
    setTitle(note.title);
    setBody(note.body);
    setPinned(!!note.pinned);
    setServerVersion(note.version);
    const draft = loadDraft(note.id);
    if (draft && (draft.baseVersion !== note.version || draft.title !== note.title || draft.body !== note.body)) {
      setDraftNotice(`Local draft differs from the server version (draft base v${draft.baseVersion}, server v${note.version}, saved ${draft.savedAt}).`);
      (window as any).__pendingDraftFor = note.id;
      (window as any).__pendingDraft = draft;
    } else if (draft) {
      clearDraft(note.id);
    }
  }, [q.data]);

  function scheduleSave(nextTitle: string, nextBody: string, nextPinned = latest.current.pinned) {
    if (timer.current) window.clearTimeout(timer.current);
    if (latest.current.conflict) return;
    const v = latest.current.serverVersion;
    if (v == null) return;
    setSaveState("dirty"); setMessage("Unsaved changes…");
    saveDraft({ noteId: id, baseVersion: v, title: nextTitle, body: nextBody, savedAt: new Date().toLocaleString() });
    timer.current = window.setTimeout(async () => {
      const cur = latest.current;
      if (cur.conflict || cur.serverVersion == null) return;
      if (!cur.title.trim()) { setSaveState("error"); setMessage("Title cannot be empty."); return; }
      setSaveState("saving"); setMessage("Saving…");
      try {
        const res = await api.updateNote(id, cur.serverVersion, { title: cur.title, body: cur.body, pinned: cur.pinned });
        setServerVersion(res.note.version);
        setPinned(!!res.note.pinned);
        setSaveState("saved"); setMessage(`Saved (v${res.note.version}).`);
        qc.setQueryData(["note", id], res);
        qc.invalidateQueries({ queryKey: ["notes"] });
        qc.invalidateQueries({ queryKey: ["search"] });
        saveDraft({ noteId: id, baseVersion: res.note.version, title: res.note.title, body: res.note.body, savedAt: new Date().toLocaleString() });
      } catch (e: any) {
        if (e?.status === 409) {
          setConflict(e?.message || "Conflict: a newer version exists on the server.");
          setSaveState("conflict");
          setMessage("Conflict — local edits were NOT overwritten.");
        } else {
          setSaveState("error");
          setMessage(e?.message || "Save failed.");
        }
      }
    }, 600);
  }

  async function uploadAndInsert(file: File) {
    const note = q.data?.note;
    if (!note || note.trashed_at) return;
    if (!/^image\/(jpeg|png|webp)$/i.test(file.type) && !/\.(jpe?g|png|webp)$/i.test(file.name)) { setImgMsg("Unsupported image type. Use JPEG, PNG, or WebP."); return; }
    if (file.size > 10 * 1024 * 1024) { setImgMsg("Image exceeds 10 MB."); return; }
    setImgMsg("Uploading image…");
    try {
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result || ""));
        r.onerror = () => reject(new Error("read failed"));
        r.readAsDataURL(file);
      });
      const res = await api.uploadImage(dataBase64, id);
      const alt = (file.name || "image").replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim() || "image";
      const md = `![${alt}](${res.url})`;
      const ta = bodyRef.current;
      if (ta && (mode === "write" || mode === "source")) {
        const start = ta.selectionStart ?? ta.value.length;
        const end = ta.selectionEnd ?? ta.value.length;
        const v = ta.value;
        const next = v.slice(0, start) + md + v.slice(end);
        applyEdit({ next, selStart: start + md.length, selEnd: start + md.length });
      } else {
        const cur = latest.current.body || "";
        const next = cur + (cur && !cur.endsWith("\n") ? "\n\n" : "") + md + "\n";
        setBody(next);
        scheduleSave(latest.current.title, next);
        setMode("write");
      }
      setImgMsg(res.deduped ? "Image inserted (deduplicated)." : "Image inserted.");
      setTimeout(() => setImgMsg(""), 2500);
    } catch (e: any) {
      setImgMsg(e?.message || "Image upload failed.");
    }
  }
  async function setCoverMedia(coverMediaId: string | null) {
    const cur = latest.current;
    if (!q.data?.note || q.data.note.trashed_at || cur.serverVersion == null) return;
    setCoverBusy(true); setImgMsg("");
    try {
      await api.setNoteCover(id, cur.serverVersion, coverMediaId);
      await qc.invalidateQueries({ queryKey: ["note", id] });
      initialized.current = false; // resync version/state
      setImgMsg(coverMediaId ? "Cover updated." : "Cover removed.");
      setTimeout(() => setImgMsg(""), 2000);
    } catch (e: any) {
      if (e?.status === 409) {
        setConflict(e?.message || "Conflict: a newer version exists on the server.");
        setSaveState("conflict");
        setMessage("Conflict — local edits were NOT overwritten.");
      } else setImgMsg(e?.message || "Could not update cover.");
    } finally { setCoverBusy(false); }
  }

  async function togglePinned() {
    const note = q.data?.note;
    if (note?.trashed_at || latest.current.conflict) return;
    if (timer.current) window.clearTimeout(timer.current);
    const cur = latest.current;
    if (cur.serverVersion == null || !cur.title.trim()) return;
    const next = !cur.pinned;
    setPinned(next);
    setSaveState("saving"); setMessage(next ? "Pinning…" : "Unpinning…");
    try {
      const res = await api.updateNote(id, cur.serverVersion, { title: cur.title, body: cur.body, pinned: next });
      setServerVersion(res.note.version);
      setPinned(!!res.note.pinned);
      setSaveState("saved"); setMessage(`Saved (v${res.note.version}).`);
      qc.setQueryData(["note", id], res);
      qc.invalidateQueries({ queryKey: ["notes"] });
      qc.invalidateQueries({ queryKey: ["search"] });
      saveDraft({ noteId: id, baseVersion: res.note.version, title: res.note.title, body: res.note.body, savedAt: new Date().toLocaleString() });
    } catch (e: any) {
      setPinned(cur.pinned);
      if (e?.status === 409) {
        setConflict(e?.message || "Conflict: a newer version exists on the server.");
        setSaveState("conflict");
        setMessage("Conflict — local edits were NOT overwritten.");
      } else {
        setSaveState("error");
        setMessage(e?.message || "Save failed.");
      }
    }
  }

  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);

  function restoreDraft() {
    const d = (window as any).__pendingDraft;
    if (!d || d.noteId !== id) return;
    setTitle(d.title); setBody(d.body);
    setDraftNotice(null);
    setSaveState("dirty"); setMessage("Local draft restored (not yet saved).");
    scheduleSave(d.title, d.body, latest.current.pinned);
  }
  function discardDraft() {
    clearDraft(id); setDraftNotice(null);
    if (q.data?.note) { setTitle(q.data.note.title); setBody(q.data.note.body); setPinned(!!q.data.note.pinned); setServerVersion(q.data.note.version); }
    setSaveState("idle"); setMessage("Local draft discarded.");
  }
  function reloadServer() {
    clearDraft(id); setConflict(null); setDraftNotice(null); setSaveState("idle"); setMessage("");
    initialized.current = false;
    qc.invalidateQueries({ queryKey: ["note", id] });
  }

  function applyEdit(edit: { next: string; selStart: number; selEnd: number }) {
    const note = q.data?.note;
    if (note?.trashed_at) return;
    setBody(edit.next);
    scheduleSave(latest.current.title, edit.next);
    requestAnimationFrame(() => {
      const ta = bodyRef.current;
      if (ta) { ta.focus(); ta.setSelectionRange(edit.selStart, edit.selEnd); }
    });
  }
  function tb(action: string) {
    const ta = bodyRef.current;
    if (!ta) return;
    if (action === "bold") applyEdit(insertAround(ta, "**", "**", "bold"));
    else if (action === "italic") applyEdit(insertAround(ta, "*", "*", "italic"));
    else if (action === "h2") applyEdit(insertPrefix(ta, "## "));
    else if (action === "list") applyEdit(insertPrefix(ta, "- "));
    else if (action === "quote") applyEdit(insertPrefix(ta, "> "));
    else if (action === "code") {
      const s = ta.selectionStart ?? 0, e = ta.selectionEnd ?? 0;
      if (ta.value.slice(s, e).includes("\n")) applyEdit(insertAround(ta, "```\n", "\n```", "code"));
      else applyEdit(insertAround(ta, "`", "`", "code"));
    }
    else if (action === "link") applyEdit(insertAround(ta, "[", "](https://)", "link text"));
    else if (action === "wikilink") applyEdit(insertAround(ta, "[[", "]]", "Note title"));
  }

  if (q.isLoading) return <div className="status">Loading note…</div>;
  if (q.isError) return <div className="banner conflict">Error: {(q.error as any)?.message}</div>;
  const note = q.data?.note;
  if (!note) return <div className="banner conflict">Note not found.</div>;

  const editing = mode === "write" || mode === "source";
  const runningTitle = (title || note.title || "Untitled").trim() || "Untitled";
  const folioNo = (serverVersion ?? note.version ?? 0).toString().padStart(2, "0");

  return (
    <div className="editor-shell reading-room-calm codex-reading">
      <header className="codex-masthead">
        <div className="codex-folio-row">
          <p className="codex-folio meta">Folio R.{folioNo} · Codex · {mode === "preview" ? "Reading spread" : "Drafting spread"}</p>
          <p className="codex-running">Running title · {runningTitle}</p>
        </div>
        <div className="codex-header-row">
          <div className="toolbar">
            <Link to="/library">← Library</Link>
            <span className={`status ${saveState} row`} style={{ gap: "0.35rem" }}>
              {saveState === "saving" ? <span className="orbital-progress" aria-hidden="true" /> : null}
              <span>{conflict ? "Conflict — local edits kept; not overwritten" : (message || `v${serverVersion ?? note.version}`)}</span>
            </span>
          </div>
          <div className="codex-header-tools">
            {!note.trashed_at && (
              <button type="button" className="btn-aurora ripple-host" aria-pressed={pinned} onClick={togglePinned} title={pinned ? "Unpin note" : "Pin note"}>
                {pinned ? "Unpin" : "Pin"}
              </button>
            )}
            <div className="mode-toggle row">
              <button aria-pressed={mode === "write"} onClick={() => setMode("write")}>Write</button>
              <button aria-pressed={mode === "preview"} onClick={() => setMode("preview")}>Preview</button>
              <button aria-pressed={mode === "source"} onClick={() => setMode("source")}>Source</button>
            </div>
            {!note.trashed_at && <button className="danger ripple-host" onClick={() => { if (confirm("Move this note to trash?")) trash.mutate(); }} disabled={trash.isPending}>Trash</button>}
          </div>
        </div>
      </header>

      {note.trashed_at && <div className="banner">This note is in trash. Restore it from <Link to="/trash">Trash</Link> to edit.</div>}
      {draftNotice && (
        <div className="banner draft">
          <strong>Crash-draft recovery:</strong> {draftNotice}
          <div className="row" style={{ marginTop: "0.5rem" }}>
            <button className="primary" onClick={restoreDraft}>Restore local draft</button>
            <button onClick={discardDraft}>Discard local draft</button>
          </div>
        </div>
      )}
      {conflict && (
        <div className="banner conflict">
          <strong>Save conflict (409):</strong> {conflict} Your local edits were <strong>not overwritten</strong>.
          <div className="row" style={{ marginTop: "0.5rem" }}>
            <button className="primary" onClick={reloadServer}>Reload server version (discard local edits)</button>
          </div>
        </div>
      )}
      {saveState === "error" && !conflict && message && <div className="banner conflict">{message}</div>}

      <div className="codex-spread">
        <input
          className="title-input codex-title-input"
          value={title}
          onChange={(e) => { const v = e.target.value; setTitle(v); if (!note.trashed_at) scheduleSave(v, body); }}
          placeholder="Note title"
          disabled={!!note.trashed_at}
          aria-label="Note title"
        />

        {editing && !note.trashed_at && (
          <div className="editor-toolbar codex-toolbar" role="toolbar" aria-label="Formatting toolbar">
            <button type="button" onClick={() => tb("bold")} title="Bold"><strong>B</strong></button>
            <button type="button" onClick={() => tb("italic")} title="Italic"><em>I</em></button>
            <button type="button" onClick={() => tb("h2")} title="Heading">H2</button>
            <button type="button" onClick={() => tb("list")} title="List">• List</button>
            <button type="button" onClick={() => tb("quote")} title="Quote">❝</button>
            <button type="button" onClick={() => tb("code")} title="Code">&lt;/&gt;</button>
            <button type="button" onClick={() => tb("link")} title="Link">Link</button>
            <button type="button" onClick={() => tb("wikilink")} title="Wikilink [[ ]]">[[ ]]</button>
            <button type="button" onClick={() => imgInputRef.current?.click()} title="Insert image">Image</button>
            <input ref={imgInputRef} type="file" accept="image/jpeg,image/png,image/webp" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) uploadAndInsert(f); }} />
          </div>
        )}

        {imgMsg && <div className={/fail|error|unsupported|exceed|could not/i.test(imgMsg) ? "banner conflict" : "banner"} style={{ margin: 0 }}>{imgMsg}</div>}

        {mode === "preview" ? (
          <div className="codex-writing-surface">
            <div className="muted meta" style={{ marginBottom: "0.5rem" }}>Preview (sanitized Markdown). Wikilinks like <code>[[Note Title]]</code> become internal links.</div>
            <div className="reading-spine-wrap">
              <ReadingSpine scrollEl={renderedEl} contentKey={`${id}:${mode}:${body.length}:${note.version}`} label="Reading progress and section markers" />
              <MarkdownView containerRef={setRenderedEl} source={body} outgoingLinks={note.outgoingLinks || []} />
            </div>
            {!note.trashed_at && <div style={{ marginTop: "0.6rem" }}><button onClick={() => setMode("write")}>Edit</button></div>}
          </div>
        ) : (
          <div className="codex-writing-surface">
            <div className="reading-spine-wrap">
              <ReadingSpine scrollEl={taEl} contentKey={`${id}:${mode}:${title.length}`} label="Scroll progress" />
              <textarea
                ref={(el) => { bodyRef.current = el; setTaEl(el); }}
                className={mode === "source" ? "body-source" : "body-source body-write"}
                value={body}
                onChange={(e) => { const v = e.target.value; setBody(v); if (!note.trashed_at) scheduleSave(title, v); }}
                placeholder="Write Markdown… Use [[Note Title]] to link to another note."
                disabled={!!note.trashed_at}
                aria-label={mode === "source" ? "Note body (Markdown source)" : "Note body (Markdown editor)"}
              />
            </div>
          </div>
        )}
      </div>

      <div className="codex-meta-panels">
        {!note.trashed_at && (
          <section className="codex-meta-panel" aria-label="Cover and tags">
            <h3>Cover & tags</h3>
            <div className="row" style={{ gap: "0.5rem", flexWrap: "wrap", alignItems: "center", marginBottom: "0.5rem" }}>
              <span className="muted" style={{ fontSize: "0.9rem" }}>Cover:</span>
              {note.cover_media_id ? <img src={`/api/media/file/${note.cover_media_id}`} alt="Cover" style={{ width: 48, height: 48, objectFit: "cover", borderRadius: 6, border: "1px solid var(--border)" }} /> : null}
              <button type="button" onClick={() => coverInputRef.current?.click()} disabled={coverBusy}>{note.cover_media_id ? "Change cover" : "Set cover"}</button>
              {note.cover_media_id ? <button type="button" onClick={() => setCoverMedia(null)} disabled={coverBusy}>Remove cover</button> : null}
              <input ref={coverInputRef} type="file" accept="image/jpeg,image/png,image/webp" style={{ display: "none" }} onChange={async (e) => {
                const f = e.target.files?.[0]; e.target.value = "";
                if (!f || !id) return;
                if (f.size > 10*1024*1024) { setImgMsg("Image exceeds 10 MB."); return; }
                setCoverBusy(true); setImgMsg("Uploading cover…");
                try {
                  const dataBase64 = await new Promise<string>((res,rej)=>{const r=new FileReader(); r.onload=()=>res(String(r.result||"")); r.onerror=()=>rej(new Error("read")); r.readAsDataURL(f);});
                  const up = await api.uploadImage(dataBase64, id);
                  await setCoverMedia(up.media.id);
                } catch (err:any) { setImgMsg(err?.message || "Cover upload failed."); setCoverBusy(false); }
              }} />
            </div>
            <div className="row" style={{ gap: "0.35rem", flexWrap: "wrap", alignItems: "center" }}>
              <span className="muted" style={{ fontSize: "0.9rem" }}>Tags:</span>
              {(note.tags ?? []).length === 0 && <span className="muted" style={{ fontSize: "0.9rem" }}>None</span>}
              {(note.tags ?? []).map((t) => (
                <span key={t.id} className="row" style={{ gap: "0.15rem", border: "1px solid var(--border, #ccc)", borderRadius: 999, padding: "0.05rem 0.45rem", fontSize: "0.88rem" }}>
                  <span>{t.name}</span>
                  <button type="button" aria-label={`Remove tag ${t.name}`} title="Remove tag" onClick={() => removeTag.mutate(t.id)} disabled={removeTag.isPending} style={{ border: 0, background: "transparent", cursor: "pointer", padding: 0 }}>×</button>
                </span>
              ))}
            </div>
            <div className="row" style={{ gap: "0.4rem", flexWrap: "wrap", marginTop: "0.35rem", alignItems: "center" }}>
              <select aria-label="Add existing tag" value={tagPick} onChange={(e) => { const v = e.target.value; setTagPick(v); if (v) addTag.mutate(v); }} disabled={addTag.isPending || allTagsQ.isLoading || !!note.trashed_at}>
                <option value="">Add tag…</option>
                {(allTagsQ.data?.tags ?? []).filter((t) => !(note.tags ?? []).some((x) => x.id === t.id)).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <input value={newTagName} onChange={(e) => setNewTagName(e.target.value)} placeholder="New tag" aria-label="Create and add tag" style={{ maxWidth: 180 }} disabled={!!note.trashed_at} />
              <button type="button" onClick={() => { if (newTagName.trim()) createAndAddTag.mutate(newTagName); }} disabled={createAndAddTag.isPending || !newTagName.trim() || !!note.trashed_at}>Create & add</button>
              {allTagsQ.isLoading && <span className="status">Loading tags…</span>}
            </div>
            {tagMsg && <div className="banner conflict" style={{ marginTop: "0.35rem" }}>{tagMsg}</div>}
            {allTagsQ.isError && <div className="banner conflict" style={{ marginTop: "0.35rem" }}>Could not load tags.</div>}
          </section>
        )}

        {!note.trashed_at && (
          <section className="codex-meta-panel" aria-label="Collections">
            <h3>Collections</h3>
            <div className="row" style={{ gap: "0.3rem", flexWrap: "wrap", minHeight: "1.6rem" }}>
              {(noteCollectionsQ.data?.collections ?? []).filter((c: any) => c.hasNote).length === 0 && <span className="muted" style={{ fontSize: "0.9rem" }}>None</span>}
              {(noteCollectionsQ.data?.collections ?? []).filter((c: any) => c.hasNote).map((c: any) => (
                <span key={c.id} className="row" style={{ gap: "0.15rem", border: "1px solid var(--border, #ccc)", borderRadius: 999, padding: "0.05rem 0.45rem", fontSize: "0.88rem" }}>
                  <Link to={`/library/collections/${c.id}`} style={{ color: "inherit", textDecoration: "none" }}>{c.title}</Link>
                  <button type="button" aria-label={`Remove from collection ${c.title}`} title="Remove from collection" onClick={() => removeFromCollection.mutate(c.id)} disabled={removeFromCollection.isPending} style={{ border: 0, background: "transparent", cursor: "pointer", padding: 0 }}>×</button>
                </span>
              ))}
            </div>
            <div className="row" style={{ gap: "0.4rem", flexWrap: "wrap", marginTop: "0.35rem", alignItems: "center" }}>
              <select aria-label="Add to collection" value={collectionPick} onChange={(e) => { const v = e.target.value; setCollectionPick(v); if (v) addToCollection.mutate(v); }} disabled={addToCollection.isPending || noteCollectionsQ.isLoading || !!note.trashed_at}>
                <option value="">Add to collection…</option>
                {(noteCollectionsQ.data?.collections ?? []).filter((c: any) => !c.hasNote).map((c: any) => <option key={c.id} value={c.id}>{c.title}</option>)}
              </select>
              <Link to="/library" className="meta">Manage collections</Link>
              {noteCollectionsQ.isLoading && <span className="status">Loading collections…</span>}
            </div>
            {collectionMsg && <div className="banner conflict" style={{ marginTop: "0.35rem" }}>{collectionMsg}</div>}
            {noteCollectionsQ.isError && <div className="banner conflict" style={{ marginTop: "0.35rem" }}>Could not load collections.</div>}
          </section>
        )}

        <section className="note-links-section codex-meta-panel" aria-labelledby="backlinks-heading">
          <h3 id="backlinks-heading">Backlinks <span className="meta">(Traces of Thought)</span></h3>
          {(note.backlinks && note.backlinks.length > 0) ? (
            <ul style={{ margin: 0, paddingLeft: "1.2rem" }}>
              {note.backlinks.map((b) => (
                <li key={b.id} className="trace-row"><Link className="trace-link" to={`/notes/${b.id}`}>{b.title}</Link></li>
              ))}
            </ul>
          ) : (
            <p className="muted" style={{ margin: 0 }}>No notes link to this note yet.</p>
          )}
        </section>

        <section className="note-links-section codex-meta-panel" aria-labelledby="unresolved-heading">
          <h3 id="unresolved-heading">Unresolved links <span className="meta">(Traces of Thought)</span></h3>
          {(note.unresolvedLinks && note.unresolvedLinks.length > 0) ? (
            <ul style={{ margin: 0, paddingLeft: "1.2rem" }}>
              {note.unresolvedLinks.map((u) => (
                <li key={`${u.target_norm}:${u.occurrence}`} className="trace-row"><code className="trace-link" tabIndex={0}>[[{u.raw_target}]]</code> <span className="muted">(no matching live note)</span></li>
              ))}
            </ul>
          ) : (
            <p className="muted" style={{ margin: 0 }}>No unresolved links in this note.</p>
          )}
        </section>

        <section className="temporal-layers codex-meta-full" aria-labelledby="temporal-heading">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
            <h3 id="temporal-heading" style={{ fontSize: "0.92rem", margin: 0, fontFamily: "var(--font-ui)" }}>Temporal Layers <span className="meta">(existing revision data)</span></h3>
            <button type="button" className="btn-aurora" onClick={() => setTemporalOpen(v => !v)} aria-expanded={temporalOpen}>{temporalOpen ? "Hide layers" : "Show layers"}</button>
          </div>
          {temporalOpen ? (
            <div className="temporal-stack" aria-label="Version layers">
              <div className="temporal-page is-history" aria-hidden="true">
                <span className="temporal-badge history">Historical snapshots</span>
                <div className="muted" style={{ marginTop: "0.35rem", fontSize: "0.9rem" }}>No stored historical version snapshots are available for this note in the current archive. Temporal Layers presents existing revision data only and never fabricates history.</div>
              </div>
              <div className="temporal-page is-current">
                <div className="row" style={{ gap: "0.4rem", flexWrap: "wrap", alignItems: "center" }}>
                  <span className="temporal-badge current">Current editable layer</span>
                  <span className="meta">v{serverVersion ?? note.version}</span>
                  <span className="meta">updated {new Date(note.updated_at).toLocaleString()}</span>
                </div>
                <div className="muted" style={{ marginTop: "0.35rem", fontSize: "0.9rem" }}>Comparison is against the current editable content. Previewing or navigating layers never overwrites note content; only normal editing and explicit save/conflict flows change the current layer.</div>
              </div>
            </div>
          ) : (
            <p className="muted" style={{ margin: "0.5rem 0 0", fontSize: "0.9rem" }}>Layered presentation of existing note revision state. Historical snapshots are not stored; the current editable version is always shown explicitly.</p>
          )}
        </section>
      </div>

      <ContextualDock
        textarea={taEl}
        renderedEl={renderedEl}
        enabled={!note.trashed_at}
        onWrapWikilink={() => {
          const ta = bodyRef.current;
          if (!ta || note.trashed_at || latest.current.conflict) return;
          ta.focus();
          applyEdit(insertAround(ta, "[[", "]]", ta.value.slice(ta.selectionStart ?? 0, ta.selectionEnd ?? 0) || "Note title"));
        }}
        onCreateNoteFromSelection={async (text) => {
          if (note.trashed_at || latest.current.conflict) return;
          const firstLine = text.split(/\r?\n/).map(s => s.trim()).find(Boolean) || "Selected note";
          const t = firstLine.length > 120 ? firstLine.slice(0, 117) + "…" : firstLine;
          try {
            const res = await api.createNote({ title: t, body: text });
            signalToast(`Note created from selection: “${res.note.title}”`, "info");
            qc.invalidateQueries({ queryKey: ["notes"] });
            const ta = bodyRef.current;
            if (ta && (mode === "write" || mode === "source") && !latest.current.conflict) {
              ta.focus();
              applyEdit(insertAround(ta, "[[", "]]", res.note.title));
            }
          } catch (e: any) {
            signalToast(e?.message || "Could not create note from selection.", "warn");
          }
        }}
      />
    </div>
  );
}
