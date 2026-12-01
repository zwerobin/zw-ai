import { getToken } from "./auth";

export interface User { id: string; name: string; email: string }
export interface Room { id: string; name: string; created_by: string; created_at: number; model: string | null }
export interface ChatMessage {
  id: string;
  kind: "ai_request" | "team" | "ai";
  text: string;
  createdAt: number;
  /** AI answers: which model answered */
  model?: string;
  author: { id: string; name: string } | null;
}
export interface Version { id: number; author: string; summary: string; createdAt: number }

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

export const ticket = (roomId: string) =>
  api<{ ticket: string }>("POST", `/rooms/${roomId}/ticket`).then((r) => r.ticket);
