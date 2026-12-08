// Collaboration room server: REST API, real-time chat + document over
// WebSockets, and the web app (static files).
import { join, normalize } from "node:path";
import type { ServerWebSocket } from "bun";
import { AuthError, bearer, verifyToken, type AuthUser } from "./auth";
import { assertConfig, config } from "./config";
import * as db from "./db";
import { closeDocConnection, dropDoc, getDocHtml, getDocJson, handleDocMessage, MAX_DOC_MESSAGE_BYTES, openDocConnection, setDocHtml } from "./docs";
import { fileName, toDocx } from "./export";
import { extract, FileError, MAX_FILE_BYTES } from "./files";
import { previewFrame, secure } from "./security";
import {
  broadcast,
  DEFAULT_TITLE,
  handleSend,
  joinRoom,
  kickFromRoom,
  leaveRoom,
  publicMessage,
  publicPreview,
  publicVersion,
  regenerate,
  stopAi,
} from "./live";

assertConfig();

// Last line of defence: in Bun an exception in a WebSocket handler or timer
// ends the whole process. Log it instead of taking the app down for everyone.
process.on("uncaughtException", (e) => console.error("Uncaught exception:", e));
process.on("unhandledRejection", (e) => console.error("Unhandled rejection:", e));

/** Bigger request bodies are refused by Bun itself (uploads are max 15 MB + form overhead). */
const MAX_BODY_BYTES = MAX_FILE_BYTES + 1024 * 1024;

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const fail = (status: number, error: string) => json({ error }, status);

// ---- WebSocket tickets: short-lived, so the login token never goes into a URL ----
const TICKET_TTL_MS = 60_000;
const tickets = new Map<string, { user: AuthUser; roomId: string; expires: number }>();
function issueTicket(user: AuthUser, roomId: string): string {
  const now = Date.now();
  for (const [t, v] of tickets) if (v.expires < now) tickets.delete(t);
  const ticket = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
  tickets.set(ticket, { user, roomId, expires: now + TICKET_TTL_MS });
  return ticket;
}

type WsData = { kind: "chat" | "doc"; roomId: string; user: AuthUser };

async function authenticate(request: Request): Promise<AuthUser> {
  const user = await verifyToken(bearer(request));
  db.upsertUser(user); // known colleagues = everyone who has signed in once
  return user;
}

function requireMember(roomId: string, user: AuthUser) {
  const room = db.getRoom(roomId);
  if (!room || !db.isMember(roomId, user.id)) return undefined; // same answer: no leak whether it exists
  return room;
}

async function api(request: Request, path: string[]): Promise<Response> {
  const user = await authenticate(request);
  const method = request.method;
  const body = async () => (await request.json().catch(() => ({}))) as Record<string, unknown>;

  // /api/me, /api/users
  if (path[0] === "me" && method === "GET") return json(user);
  if (path[0] === "users" && method === "GET") return json(db.listUsers());
  if (path[0] === "models" && method === "GET") {
    return json({ models: config.ai.models, default: config.ai.models[0] });
  }

  if (path[0] !== "rooms") return fail(404, "Not found");

  // /api/rooms
  if (path.length === 1) {
    if (method === "GET") return json(db.roomsOfUser(user.id));
    if (method === "POST") {
      // New chats start untitled; the AI names them after the first answer.
      const name = String((await body()).name ?? "").trim().slice(0, 120) || DEFAULT_TITLE;
      return json(db.createRoom(name, user.id), 201);
    }
    return fail(405, "Method not allowed");
  }

  const roomId = path[1]!;
  const room = requireMember(roomId, user);
  if (!room) return fail(404, "Raum nicht gefunden");
  const sub = path[2];

  if (!sub) {
    if (method === "GET") return json({ room, members: db.membersOf(roomId) });
    if (method === "PATCH") {
      const b = await body();
      if (b.model !== undefined) {
        const model = String(b.model);
        if (!config.ai.models.includes(model)) return fail(422, "Dieses Modell ist nicht freigegeben");
        db.setRoomModel(roomId, model);
      }
      if (b.name !== undefined) {
        const name = String(b.name).trim().slice(0, 120);
        if (!name) return fail(422, "Name fehlt");
        db.renameRoom(roomId, name);
      }
      broadcast(roomId, { type: "room", room: db.getRoom(roomId) });
      return json(db.getRoom(roomId));
    }
    if (method === "DELETE") {
      if (room.created_by !== user.id) return fail(403, "Nur wer den Raum angelegt hat, kann ihn löschen");
      for (const m of db.membersOf(roomId)) kickFromRoom(roomId, m.id);
      dropDoc(roomId); // before deleting: an open document must not be saved afterwards
      db.deleteRoom(roomId);
      return json({ deleted: true });
    }
  }

  if (sub === "ticket" && method === "POST") return json({ ticket: issueTicket(user, roomId) });

  if (sub === "members") {
    if (method === "POST") {
      const userId = String((await body()).userId ?? "");
      if (!db.getUser(userId)) return fail(422, "Unbekannte Person");
      db.addMember(roomId, userId);
      broadcast(roomId, { type: "members", members: db.membersOf(roomId) });
      return json(db.membersOf(roomId));
    }
    if (method === "DELETE" && path[3]) {
      const target = path[3];
      if (target !== user.id && room.created_by !== user.id) {
        return fail(403, "Nur wer den Raum angelegt hat, kann andere entfernen");
      }
      if (target === room.created_by) return fail(422, "Wer den Raum angelegt hat, kann nicht entfernt werden");
      db.removeMember(roomId, target);
      kickFromRoom(roomId, target);
      broadcast(roomId, { type: "members", members: db.membersOf(roomId) });
      return json({ removed: true });
    }
  }

  if (sub === "messages" && method === "GET") return json(db.recentMessages(roomId).map(publicMessage));

  // Previews (3D models / HTML views by the AI): list and code of one version.
  if (sub === "previews" && method === "GET") {
    if (!path[3]) return json(db.listPreviews(roomId).map(publicPreview));
    const p = db.getPreview(roomId, Number(path[3]));
    if (!p) return fail(404, "Vorschau nicht gefunden");
    return json({ ...publicPreview(p), code: p.code });
  }

  // Word download of the current document.
  if (sub === "export.docx" && method === "GET") {
    const bytes = await toDocx(getDocJson(roomId), room.name);
    const name = fileName(room.name, "docx");
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename="document.docx"; filename*=UTF-8''${encodeURIComponent(name)}`,
        "Cache-Control": "no-store",
      },
    });
  }

  if (sub === "files") {
    if (method === "POST" && !path[3]) {
      const length = Number(request.headers.get("content-length") ?? 0);
      if (length > MAX_FILE_BYTES + 64 * 1024) return fail(413, "Datei ist größer als 15 MB");
      const form = await request.formData().catch(() => null);
      const file = form?.get("file");
      if (!(file instanceof File)) return fail(422, "Keine Datei");
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const x = await extract(file.name, bytes);
        const rec = db.addFile({
          room_id: roomId,
          user_id: user.id,
          name: file.name.slice(0, 200),
          mime: x.mime,
          size: bytes.byteLength,
          kind: x.kind,
          text: x.text ?? null,
          data: x.data ?? null,
        });
        return json({ id: rec.id, name: rec.name, mime: rec.mime, size: rec.size, kind: rec.kind }, 201);
      } catch (e) {
        if (e instanceof FileError) return fail(e.status, e.message);
        throw e;
      }
    }
    // Image preview (members only; served with the sniffed type, never as HTML).
    if (method === "GET" && path[3]) {
      const f = db.getFile(roomId, path[3]);
      if (!f || f.kind !== "image" || !f.data) return fail(404, "Datei nicht gefunden");
      return new Response(new Uint8Array(f.data), {
        headers: { "Content-Type": f.mime, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=3600" },
      });
    }
  }

  if (sub === "versions") {
    const versionId = path[3] ? Number(path[3]) : undefined;
    if (versionId === undefined) {
      if (method === "GET") return json(db.listVersions(roomId).map(publicVersion));
      if (method === "POST") {
        const summary = String((await body()).summary ?? "").trim().slice(0, 200) || "Version gespeichert";
        const v = db.addVersion({ room_id: roomId, html: getDocHtml(roomId), author_id: user.id, author_label: user.name, summary });
        broadcast(roomId, { type: "version", version: publicVersion(v) });
        return json(publicVersion(v), 201);
      }
    } else {
      const version = db.getVersion(roomId, versionId);
      if (!version) return fail(404, "Version nicht gefunden");
      if (!path[4] && method === "GET") return json({ ...publicVersion(version), html: version.html });
      if (path[4] === "restore" && method === "POST") {
        setDocHtml(roomId, version.html);
        const v = db.addVersion({
          room_id: roomId,
          html: version.html,
          author_id: user.id,
          author_label: user.name,
          summary: `Version ${version.id} wiederhergestellt`,
        });
        broadcast(roomId, { type: "version", version: publicVersion(v) });
        return json(publicVersion(v));
      }
    }
  }

  return fail(404, "Not found");
}

// ---- static web app (SPA) ----
async function serveStatic(pathname: string): Promise<Response> {
  const root = normalize(config.staticDir);
  const file = normalize(join(root, pathname));
  if (file.startsWith(root) && pathname !== "/") {
    const f = Bun.file(file);
    if (await f.exists()) {
      const immutable = pathname.startsWith("/assets/");
      return new Response(f, {
        headers: { "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-cache" },
      });
    }
  }
  // Missing files (e.g. /favicon.ico) get a 404, not the app page.
  if (/\.[a-z0-9]+$/i.test(pathname)) return new Response("Not found", { status: 404 });
  const index = Bun.file(join(root, "index.html"));
  if (await index.exists()) return new Response(index, { headers: { "Cache-Control": "no-cache" } });
  return new Response("Web app not built (run: bun run build)", { status: 404 });
}

const server = Bun.serve<WsData, never>({
  port: config.port,
  maxRequestBodySize: MAX_BODY_BYTES,
  async fetch(request, srv) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === "/healthz") return new Response("ok");

    // Isolated page for AI-written 3D/HTML code (own strict CSP, see security.ts).
    if (pathname === "/preview-frame") return secure(await previewFrame(), "preview");

    // /ws/chat/<roomId>?ticket=…  and  /ws/doc/<roomId>?ticket=…
    const ws = /^\/ws\/(chat|doc)\/([\w-]+)$/.exec(pathname);
    if (ws) {
      const key = url.searchParams.get("ticket") ?? "";
      const ticket = tickets.get(key);
      tickets.delete(key); // single use (it appears in access logs)
      const roomId = ws[2]!;
      if (!ticket || ticket.expires < Date.now() || ticket.roomId !== roomId) {
        return new Response("Invalid ticket", { status: 401 });
      }
      if (!db.isMember(roomId, ticket.user.id)) return new Response("Forbidden", { status: 403 });
      const ok = srv.upgrade(request, { data: { kind: ws[1] as "chat" | "doc", roomId, user: ticket.user } });
      return ok ? undefined : new Response("Upgrade failed", { status: 400 });
    }

    if (pathname.startsWith("/api/")) {
      try {
        return secure(await api(request, pathname.slice(5).split("/").filter(Boolean)), "api");
      } catch (e) {
        if (e instanceof AuthError) return secure(fail(401, e.message), "api");
        console.error("API error:", e);
        return secure(fail(500, "Interner Fehler"), "api");
      }
    }

    return secure(await serveStatic(pathname), "app");
  },
  websocket: {
    maxPayloadLength: MAX_DOC_MESSAGE_BYTES + 1024, // bigger frames: Bun closes the socket
    open(ws: ServerWebSocket<WsData>) {
      if (ws.data.kind === "chat") joinRoom(ws.data.roomId, ws as any);
      else openDocConnection(ws.data.roomId, ws);
    },
    message(ws: ServerWebSocket<WsData>, message) {
      try {
        onSocketMessage(ws, message);
      } catch (e) {
        // Malformed input from one client: close only that socket.
        console.warn(`Closing ${ws.data.kind} socket of ${ws.data.user.id}:`, (e as Error)?.message ?? e);
        ws.close(1003, "invalid message");
      }
    },
    close(ws: ServerWebSocket<WsData>) {
      try {
        if (ws.data.kind === "chat") leaveRoom(ws.data.roomId, ws as any);
        else closeDocConnection(ws.data.roomId, ws);
      } catch (e) {
        console.error("Error while closing socket:", e);
      }
    },
  },
});

function onSocketMessage(ws: ServerWebSocket<WsData>, message: string | Buffer): void {
  // Membership may have changed since the socket was opened.
  if (!db.isMember(ws.data.roomId, ws.data.user.id)) return void ws.close(4003, "not a member");
  if (ws.data.kind === "doc") {
    if (typeof message !== "string") handleDocMessage(ws.data.roomId, ws, new Uint8Array(message));
    return;
  }
  if (typeof message !== "string") return;
  let event: any;
  try {
    event = JSON.parse(message);
  } catch {
    return;
  }
  if (event?.type === "send" && typeof event.text === "string") {
    const fileIds = Array.isArray(event.fileIds) ? event.fileIds.filter((x: unknown) => typeof x === "string") : [];
    const error = handleSend(ws.data.roomId, ws.data.user, event.text, event.toAI !== false, fileIds);
    if (error) ws.send(JSON.stringify({ type: "error", message: error }));
  } else if (event?.type === "stop") {
    stopAi(ws.data.roomId);
  } else if (event?.type === "regenerate") {
    regenerate(ws.data.roomId);
  }
}

console.log(`Room server on http://localhost:${server.port}`);
