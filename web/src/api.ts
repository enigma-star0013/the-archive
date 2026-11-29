import type { Collection, CollectionDetail, GraphResponse, Note, SearchResponse, Tag } from "./types";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: { "accept": "application/json", ...(init?.headers || {}) },
    ...init,
  });
  if (res.status === 204) return undefined as unknown as T;
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (!res.ok) {
    const err: any = new Error(data?.error?.message || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data?.error?.code;
    err.data = data;
    throw err;
  }
  return data as T;
}

export const api = {
  listNotes: () => request<{ notes: Note[] }>("/api/notes"),
  listTrash: () => request<{ notes: Note[] }>("/api/trash"),
  getNote: (id: string) => request<{ note: Note }>(`/api/notes/${id}`),
  createNote: (input: { title: string; body?: string }) =>
    request<{ note: Note }>("/api/notes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }),
  updateNote: (id: string, version: number, patch: { title?: string; body?: string; pinned?: boolean }) =>
    request<{ note: Note }>(`/api/notes/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "If-Match": `"${version}"` },
      body: JSON.stringify(patch),
    }),
  trashNote: (id: string) => request<{ ok: boolean }>(`/api/notes/${id}`, { method: "DELETE" }),
  restoreNote: (id: string) => request<{ note: Note }>(`/api/trash/${id}/restore`, { method: "POST" }),
  deleteTrashed: (id: string) => request<{ ok: boolean }>(`/api/trash/${id}`, { method: "DELETE" }),
  search: (params: { q: string; archived?: "exclude" | "include" | "only"; pinned?: "only"; language?: string; limit?: number; offset?: number }) => {
    const usp = new URLSearchParams();
    usp.set("q", params.q);
    if (params.archived) usp.set("archived", params.archived);
    if (params.pinned) usp.set("pinned", params.pinned);
    if (params.language) usp.set("language", params.language);
    if (params.limit) usp.set("limit", String(params.limit));
    if (params.offset) usp.set("offset", String(params.offset));
    return request<SearchResponse>(`/api/search?${usp.toString()}`);
  },
  listTags: () => request<{ tags: Tag[] }>("/api/tags"),
  createTag: (data: { name: string; color?: string | null }) =>
    request<{ tag: Tag }>("/api/tags", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) }),
  updateTag: (id: string, data: { name?: string; color?: string | null }) =>
    request<{ tag: Tag }>(`/api/tags/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(data) }),
  deleteTag: (id: string) => request<{ deleted: boolean; id: string }>(`/api/tags/${id}`, { method: "DELETE" }),
  getNoteTags: (id: string) => request<{ note_id: string; tags: Tag[] }>(`/api/notes/${id}/tags`),
  replaceNoteTags: (id: string, tagIds: string[]) =>
    request<{ note_id: string; tags: Tag[] }>(`/api/notes/${id}/tags`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ tagIds }) }),
  addNoteTag: (id: string, tagId: string) =>
    request<{ note_id: string; tags: Tag[] }>(`/api/notes/${id}/tags/${tagId}`, { method: "POST" }),
  removeNoteTag: (id: string, tagId: string) =>
    request<{ note_id: string; tags: Tag[] }>(`/api/notes/${id}/tags/${tagId}`, { method: "DELETE" }),
  uploadImage: (dataBase64: string, noteId?: string) =>
    request<{ media: { id: string; mime: string; sha256: string }; deduped: boolean; url: string }>(`/api/media/images`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dataBase64, noteId }) }),
  setNoteCover: (noteId: string, expectedVersion: number, coverMediaId: string | null) =>
    request<{ ok: boolean }>(`/api/notes/${noteId}/cover`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ expectedVersion, coverMediaId }) }),
  listCollections: () => request<{ collections: Collection[] }>("/api/collections"),
  getCollection: (id: string) => request<CollectionDetail>(`/api/collections/${id}`),
  createCollection: (data: { title: string; kind?: string; description?: string; color?: string | null; icon?: string | null; pinned?: boolean }) =>
    request<{ collection: Collection }>("/api/collections", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) }),
  updateCollection: (id: string, data: { title?: string; description?: string; color?: string | null; icon?: string | null; pinned?: boolean }) =>
    request<{ collection: Collection }>(`/api/collections/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(data) }),
  deleteCollection: (id: string) => request<{ deleted: boolean; id: string }>(`/api/collections/${id}`, { method: "DELETE" }),
  addCollectionItem: (id: string, noteId: string) => request<CollectionDetail>(`/api/collections/${id}/items`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ noteId }) }),
  removeCollectionItem: (id: string, noteId: string) => request<CollectionDetail>(`/api/collections/${id}/items/${noteId}`, { method: "DELETE" }),
  replaceCollectionItems: (id: string, noteIds: string[]) => request<CollectionDetail>(`/api/collections/${id}/items`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ noteIds }) }),
  reorderCollectionItems: (id: string, noteIds: string[]) => request<CollectionDetail>(`/api/collections/${id}/items/reorder`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ noteIds }) }),
  listNoteCollections: (noteId: string) => request<{ note_id: string; collections: Collection[] }>(`/api/notes/${noteId}/collections`),
  getGraph: (params?: { focusNoteId?: string }) => {
    const usp = new URLSearchParams();
    if (params?.focusNoteId) usp.set("focusNoteId", params.focusNoteId);
    const q = usp.toString();
    return request<GraphResponse>(`/api/graph${q ? `?${q}` : ""}`);
  },
};
