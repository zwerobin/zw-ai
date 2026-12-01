// Real-time chat per room: who is online, new messages, the AI's streamed
// answer and document versions are pushed to every member's browser.
import { runAi, type ChatTurn } from "./ai";
import type { AuthUser } from "./auth";
import { config } from "./config";
import { addMessage, addVersion, getRoom, getUser, membersOf, recentMessages, type Message, type Version } from "./db";
import { getDocHtml, setDocHtml } from "./docs";

export interface ChatSocket {
  send(data: string): unknown;
  close(code?: number, reason?: string): unknown;
  data: { user: AuthUser };
}

const sockets = new Map<string, Set<ChatSocket>>();
const aiQueues = new Map<string, Promise<void>>();
const aiBusy = new Set<string>();

/** How much chat history the AI sees per request. */
const HISTORY_LIMIT = 40;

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
  socket.send(JSON.stringify({ type: "ai_status", busy: aiBusy.has(roomId) }));
  broadcast(roomId, { type: "presence", online: online(roomId) });
}

export function leaveRoom(roomId: string, socket: ChatSocket): void {
  const set = sockets.get(roomId);
  set?.delete(socket);
  if (set?.size === 0) sockets.delete(roomId);
  else broadcast(roomId, { type: "presence", online: online(roomId) });
}

/** Closes the sockets of someone who was removed from a room. */
export function kickFromRoom(roomId: string, userId: string): void {
  for (const s of [...(sockets.get(roomId) ?? [])]) {
    if (s.data.user.id === userId) s.close(4003, "removed from room");
  }
}

export function publicMessage(m: Message) {
  return {
    id: m.id,
    kind: m.kind,
    text: m.text,
    createdAt: m.created_at,
    model: m.model ?? undefined,
    author: m.user_id ? { id: m.user_id, name: getUser(m.user_id)?.name ?? "?" } : null,
  };
}

export function publicVersion(v: Omit<Version, "html">) {
  return { id: v.id, author: v.author_label, summary: v.summary, createdAt: v.created_at };
}

/** A chat message from a person; toAI = the AI should answer. */
export function handleSend(roomId: string, user: AuthUser, text: string, toAI: boolean): void {
  const trimmed = text.trim().slice(0, 20_000);
  if (!trimmed) return;
  const msg = addMessage({ room_id: roomId, user_id: user.id, kind: toAI ? "ai_request" : "team", text: trimmed });
  broadcast(roomId, { type: "message", message: publicMessage(msg) });
  if (toAI) enqueueAi(roomId);
}

/** One AI run per room at a time; further requests wait their turn. */
function enqueueAi(roomId: string): void {
  const previous = aiQueues.get(roomId) ?? Promise.resolve();
  const next = previous.then(() => answer(roomId)).catch((e) => console.error("AI run failed:", e));
  aiQueues.set(roomId, next);
  next.finally(() => {
    if (aiQueues.get(roomId) === next) aiQueues.delete(roomId);
  });
}

async function answer(roomId: string): Promise<void> {
  const room = getRoom(roomId);
  if (!room) return;
  aiBusy.add(roomId);
  broadcast(roomId, { type: "ai_status", busy: true });
  const replyId = crypto.randomUUID();
  // The room's chosen model, if it is still offered; otherwise the default.
  const model = room.model && config.ai.models.includes(room.model) ? room.model : config.ai.models[0]!;
  try {
    const history: ChatTurn[] = recentMessages(roomId, HISTORY_LIMIT).map((m) => ({
      kind: m.kind,
      author: m.user_id ? (getUser(m.user_id)?.name ?? "?") : "KI",
      text: m.text,
    }));
    const text = await runAi(
      {
        model,
        roomName: room.name,
        participants: membersOf(roomId).map((u) => u.name),
        documentHtml: getDocHtml(roomId),
        history,
      },
      {
        onDelta: (delta) => broadcast(roomId, { type: "ai_delta", id: replyId, delta }),
        writeDocument: async (html, summary) => {
          setDocHtml(roomId, html);
          // Store what the editor schema kept, never the AI's raw HTML (the
          // version preview renders it; unknown tags/attributes are dropped).
          const version = addVersion({
            room_id: roomId,
            html: getDocHtml(roomId),
            author_id: null,
            author_label: "KI",
            summary,
          });
          broadcast(roomId, { type: "version", version: publicVersion(version) });
        },
      }
    );
    const msg = addMessage({ id: replyId, room_id: roomId, user_id: null, kind: "ai", text: text || "(keine Antwort)", model });
    broadcast(roomId, { type: "message", message: publicMessage(msg) });
  } catch (e) {
    console.error("AI error:", e);
    const msg = addMessage({
      id: replyId,
      room_id: roomId,
      user_id: null,
      kind: "ai",
      text: "Die KI ist gerade nicht erreichbar. Bitte versucht es gleich noch einmal.",
    });
    broadcast(roomId, { type: "message", message: publicMessage(msg) });
  } finally {
    aiBusy.delete(roomId);
    broadcast(roomId, { type: "ai_status", busy: false });
  }
}
