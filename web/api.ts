import { getToken } from "./auth";

export interface User { id: string; name: string; email: string }
export interface Room {
  id: string;
  name: string;
  created_by: string;
  created_at: number;
  model: string | null;
  /** only in the chat list */
  last_activity?: number;
  member_count?: number;
}
export interface FileMeta { id: string; name: string; mime: string; size: number; kind: "text" | "image" }
export interface ChatMessage {
  id: string;
  kind: "ai_request" | "team" | "ai";
  text: string;
  createdAt: number;
  /** AI answers: which model answered */
  model?: string;
  /** AI answers: 3D model / view built in this answer */
  preview?: { id: number; kind: "3d" | "html"; title: string };
  files: FileMeta[];
  author: { id: string; name: string } | null;
}
export interface Version { id: number; author: string; summary: string; createdAt: number }
export interface Preview { id: number; kind: "3d" | "html"; title: string; createdAt: number }

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { Authorization: `Bearer ${await getToken()}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error ?? `Fehler ${res.status}`, res.status);
  return data as T;
}

export const wsUrl = (path: string) =>
  `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${path}`;

/** Upload one file into a chat (multipart). */
export async function uploadFile(roomId: string, file: File): Promise<FileMeta> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`/api/rooms/${roomId}/files`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await getToken()}` },
    body: form,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error ?? `Fehler ${res.status}`, res.status);
  return data as FileMeta;
}

/** Image preview needs the login token, so it is fetched and shown as an object URL. */
export async function fileObjectUrl(roomId: string, fileId: string): Promise<string> {
  const res = await fetch(`/api/rooms/${roomId}/files/${fileId}`, {
    headers: { Authorization: `Bearer ${await getToken()}` },
  });
  if (!res.ok) throw new ApiError(`Fehler ${res.status}`, res.status);
  return URL.createObjectURL(await res.blob());
}

/** Downloads the chat's document as Word file (needs the login token, so via blob). */
export async function downloadDocx(roomId: string, title: string): Promise<void> {
  const res = await fetch(`/api/rooms/${roomId}/export.docx`, {
    headers: { Authorization: `Bearer ${await getToken()}` },
  });
  if (!res.ok) throw new ApiError(`Fehler ${res.status}`, res.status);
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = `${title.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim() || "Dokument"}.docx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const ticket = (roomId: string) =>
  api<{ ticket: string }>("POST", `/rooms/${roomId}/ticket`).then((r) => r.ticket);
