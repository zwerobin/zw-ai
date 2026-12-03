// Real-time side of a chat: presence, new messages, the AI's streamed answer
// (stop / regenerate), document versions and title changes are pushed to
// every member's browser.
import { generateTitle, runAi, type ChatTurn, type TurnFile } from "./ai";
import type { AuthUser } from "./auth";
import { config } from "./config";
import {
  addMessage,
  addVersion,
  countMessages,
  deleteMessage,
  fileMeta,
  getFile,
  addPreview,
  getRoom,
  getUser,
  lastMessage,
  latestPreview,
  previewMeta,
  membersOf,
  recentMessages,
  renameRoom,
  type Message,
  type Version,
} from "./db";
import { getDocHtml, setDocHtml } from "./docs";

export const DEFAULT_TITLE = "Neuer Chat";

export interface ChatSocket {
  send(data: string): unknown;
  close(code?: number, reason?: string): unknown;
  data: { user: AuthUser };
}

const sockets = new Map<string, Set<ChatSocket>>();
const aiQueues = new Map<string, Promise<void>>();
const running = new Map<string, AbortController>();

/** How much chat history the AI sees; file contents only for the most recent turns. */
const HISTORY_LIMIT = 40;
const FILE_CONTENT_TURNS = 10;

export function broadcast(roomId: string, event: unknown): void {
  const data = JSON.stringify(event);
  for (const s of sockets.get(roomId) ?? []) s.send(data);
}

function online(roomId: string) {
  const seen = new Map<string, { id: string; name: string }>();
  for (const s of sockets.get(roomId) ?? []) seen.set(s.data.user.id, { id: s.data.user.id, name: s.data.user.name });
  return [...seen.values()];
}

export function joinRoom(roomId: string, socket: ChatSocket): void {
  let set = sockets.get(roomId);
  if (!set) sockets.set(roomId, (set = new Set()));
  set.add(socket);
  socket.send(JSON.stringify({ type: "ai_status", busy: running.has(roomId) }));
  broadcast(roomId, { type: "presence", online: online(roomId) });
}

export function leaveRoom(roomId: string, socket: ChatSocket): void {
  const set = sockets.get(roomId);
  set?.delete(socket);
  if (set?.size === 0) sockets.delete(roomId);
  else broadcast(roomId, { type: "presence", online: online(roomId) });
}

/** Closes the sockets of someone who was removed from a chat. */
export function kickFromRoom(roomId: string, userId: string): void {
  for (const s of [...(sockets.get(roomId) ?? [])]) {
    if (s.data.user.id === userId) s.close(4003, "removed from room");
  }
}

const parseIds = (json?: string | null): string[] => {
  try {
    const v = JSON.parse(json ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
};

export function publicMessage(m: Message) {
  return {
    id: m.id,
    kind: m.kind,
    text: m.text,
    createdAt: m.created_at,
    model: m.model ?? undefined,
    preview: m.preview_id ? (previewMeta(m.room_id, m.preview_id) ?? undefined) : undefined,
    files: parseIds(m.attachments)
      .map((id) => fileMeta(m.room_id, id))
      .filter(Boolean),
    author: m.user_id ? { id: m.user_id, name: getUser(m.user_id)?.name ?? "?" } : null,
  };
}

export function publicPreview(p: { id: number; kind: string; title: string; created_at: number }) {
  return { id: p.id, kind: p.kind, title: p.title, createdAt: p.created_at };
}

export function publicVersion(v: Omit<Version, "html">) {
  return { id: v.id, author: v.author_label, summary: v.summary, createdAt: v.created_at };
}

/** A message from a person; toAI = the AI should answer. Files must be the sender's uploads in this chat. */
export function handleSend(roomId: string, user: AuthUser, text: string, toAI: boolean, fileIds: string[] = []): void {
  const trimmed = text.trim().slice(0, 20_000);
  const files = [...new Set(fileIds)]
    .slice(0, 10)
    .filter((id) => getFile(roomId, id)?.user_id === user.id);
  if (!trimmed && files.length === 0) return;
  const msg = addMessage({
    room_id: roomId,
    user_id: user.id,
    kind: toAI ? "ai_request" : "team",
    text: trimmed,
    attachments: files.length ? JSON.stringify(files) : null,
  });
  broadcast(roomId, { type: "message", message: publicMessage(msg) });
  if (toAI) enqueueAi(roomId);
}

/** Stop button: aborts the running answer (whatever was written so far is kept). */
export function stopAi(roomId: string): void {
  running.get(roomId)?.abort();
}

/** Regenerate: replace the last AI answer with a new one. */
export function regenerate(roomId: string): void {
  if (running.has(roomId) || aiQueues.has(roomId)) return;
  const last = lastMessage(roomId);
  if (!last || last.kind !== "ai") return;
  deleteMessage(last.id);
  broadcast(roomId, { type: "deleted", id: last.id });
  enqueueAi(roomId);
}

/** One AI run per chat at a time; further requests wait their turn. */
function enqueueAi(roomId: string): void {
  const previous = aiQueues.get(roomId) ?? Promise.resolve();
  const next = previous.then(() => answer(roomId)).catch((e) => console.error("AI run failed:", e));
  aiQueues.set(roomId, next);
  next.finally(() => {
    if (aiQueues.get(roomId) === next) aiQueues.delete(roomId);
  });
}

function historyFor(roomId: string): ChatTurn[] {
  const messages = recentMessages(roomId, HISTORY_LIMIT);
  return messages.map((m, i) => {
    const ids = parseIds(m.attachments);
    const recent = i >= messages.length - FILE_CONTENT_TURNS;
    const files: TurnFile[] = [];
    const names: string[] = [];
    for (const id of ids) {
      const f = getFile(roomId, id);
      if (!f) continue;
      names.push(f.name);
      if (!recent) continue;
      files.push(
        f.kind === "image"
          ? { name: f.name, kind: "image", dataUrl: `data:${f.mime};base64,${Buffer.from(f.data!).toString("base64")}` }
          : { name: f.name, kind: "text", text: f.text ?? "" }
      );
    }
    return {
      kind: m.kind,
      author: m.user_id ? (getUser(m.user_id)?.name ?? "?") : "KI",
      text: m.text,
      files,
      fileNames: names,
    };
  });
}

async function answer(roomId: string): Promise<void> {
  const room = getRoom(roomId);
  if (!room) return;
  const controller = new AbortController();
  running.set(roomId, controller);
  broadcast(roomId, { type: "ai_status", busy: true });
  const replyId = crypto.randomUUID();
  // The chat's chosen model, if it is still offered; otherwise the default.
  const model = room.model && config.ai.models.includes(room.model) ? room.model : config.ai.models[0]!;
  let partial = "";
  let previewId: number | null = null;
  let text: string;
  const current = latestPreview(roomId);
  try {
    text = await runAi(
      {
        model,
        title: room.name,
        participants: membersOf(roomId).map((u) => u.name),
        documentHtml: getDocHtml(roomId),
        preview: current ? { kind: current.kind, title: current.title, code: current.code } : null,
        history: historyFor(roomId),
      },
      {
        onDelta: (delta) => {
          partial += delta;
          broadcast(roomId, { type: "ai_delta", id: replyId, delta });
        },
        writeDocument: async (html, summary) => {
          setDocHtml(roomId, html);
          // Store what the editor schema kept, never the AI's raw HTML (the
          // version preview renders it; unknown tags/attributes are dropped).
          const version = addVersion({ room_id: roomId, html: getDocHtml(roomId), author_id: null, author_label: "KI", summary });
          broadcast(roomId, { type: "version", version: publicVersion(version) });
        },
        createPreview: async (kind, title, code) => {
          const p = addPreview({ room_id: roomId, kind, title, code });
          previewId = p.id;
          broadcast(roomId, { type: "preview", preview: publicPreview(p) });
        },
      },
      controller.signal
    );
    if (controller.signal.aborted) text = `${partial.trim()}\n\n_(abgebrochen)_`;
  } catch (e) {
    if (controller.signal.aborted) {
      text = `${partial.trim()}\n\n_(abgebrochen)_`.trim();
    } else {
      console.error("AI error:", e);
      text = "Die KI ist gerade nicht erreichbar. Bitte versuche es gleich noch einmal.";
    }
  } finally {
    running.delete(roomId);
  }
  const msg = addMessage({
    id: replyId,
    room_id: roomId,
    user_id: null,
    kind: "ai",
    text: text || "(keine Antwort)",
    model,
    preview_id: previewId,
  });
  broadcast(roomId, { type: "message", message: publicMessage(msg) });
  broadcast(roomId, { type: "ai_status", busy: false });

  // New chat: let the AI name it after the first answer.
  if (room.name === DEFAULT_TITLE && countMessages(roomId, "ai") === 1) {
    const first = recentMessages(roomId, HISTORY_LIMIT).find((m) => m.kind === "ai_request");
    if (first) {
      const title = await generateTitle(model, first.text || "Datei-Analyse");
      if (getRoom(roomId)?.name === DEFAULT_TITLE) {
        renameRoom(roomId, title);
        broadcast(roomId, { type: "room", room: getRoom(roomId) });
      }
    }
  }
}
