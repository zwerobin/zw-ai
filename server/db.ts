// Persistence: SQLite (built into Bun) on a persistent volume. One replica only.
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config";

mkdirSync(config.dataDir, { recursive: true });
export const db = new Database(join(config.dataDir, "room.sqlite"), { create: true });
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, last_seen INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, created_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS members (
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  added_at INTEGER NOT NULL, PRIMARY KEY (room_id, user_id)
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id TEXT, kind TEXT NOT NULL CHECK (kind IN ('ai_request','team','ai')),
  text TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_room ON messages(room_id, created_at);
CREATE TABLE IF NOT EXISTS docs (
  room_id TEXT PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE,
  state BLOB NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  html TEXT NOT NULL, author_id TEXT, author_label TEXT NOT NULL, summary TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS versions_room ON versions(room_id, id);
CREATE TABLE IF NOT EXISTS previews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('3d','html')), title TEXT NOT NULL, code TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS previews_room ON previews(room_id, id);
CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY, room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('text','image')), text TEXT, data BLOB, created_at INTEGER NOT NULL
);
`);

export interface User { id: string; name: string; email: string }
export interface Room { id: string; name: string; created_by: string; created_at: number; model: string | null }
export interface Message {
  id: string; room_id: string; user_id: string | null;
  kind: "ai_request" | "team" | "ai"; text: string; created_at: number;
  /** AI answers: which model answered */
  model?: string | null;
  /** user messages: attached file ids (JSON array) */
  attachments?: string | null;
  /** AI answers: preview created in this answer */
  preview_id?: number | null;
}
export interface Preview { id: number; room_id: string; kind: "3d" | "html"; title: string; code: string; created_at: number }
export interface FileRecord {
  id: string; room_id: string; user_id: string; name: string; mime: string; size: number;
  kind: "text" | "image"; text: string | null; data: Uint8Array | null; created_at: number;
}
export interface Version {
  id: number; room_id: string; html: string; author_id: string | null;
  author_label: string; summary: string; created_at: number;
}

// Migrations for columns added later.
const hasColumn = (table: string, column: string) =>
  (db.query(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === column);
if (!hasColumn("rooms", "model")) db.exec("ALTER TABLE rooms ADD COLUMN model TEXT");
if (!hasColumn("messages", "model")) db.exec("ALTER TABLE messages ADD COLUMN model TEXT");
if (!hasColumn("messages", "attachments")) db.exec("ALTER TABLE messages ADD COLUMN attachments TEXT");
if (!hasColumn("messages", "preview_id")) db.exec("ALTER TABLE messages ADD COLUMN preview_id INTEGER");

export const newId = () => crypto.randomUUID();

// ---- users ----
export function upsertUser(u: User): void {
  db.query(
    `INSERT INTO users (id, name, email, last_seen) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(id) DO UPDATE SET name = ?2, email = ?3, last_seen = ?4`
  ).run(u.id, u.name, u.email, Date.now());
}
export const listUsers = () =>
  db.query("SELECT id, name, email FROM users ORDER BY name COLLATE NOCASE").all() as User[];
export const getUser = (id: string) =>
  db.query("SELECT id, name, email FROM users WHERE id = ?").get(id) as User | null;

// ---- rooms & members ----
export function createRoom(name: string, creatorId: string): Room {
  const room: Room = { id: newId(), name, created_by: creatorId, created_at: Date.now(), model: null };
  db.transaction(() => {
    db.query("INSERT INTO rooms (id, name, created_by, created_at) VALUES (?, ?, ?, ?)")
      .run(room.id, room.name, room.created_by, room.created_at);
    db.query("INSERT INTO members (room_id, user_id, added_at) VALUES (?, ?, ?)")
      .run(room.id, creatorId, Date.now());
  })();
  return room;
}
export const getRoom = (id: string) => db.query("SELECT * FROM rooms WHERE id = ?").get(id) as Room | null;
export const renameRoom = (id: string, name: string) =>
  db.query("UPDATE rooms SET name = ? WHERE id = ?").run(name, id);
export const setRoomModel = (id: string, model: string) =>
  db.query("UPDATE rooms SET model = ? WHERE id = ?").run(model, id);
export const deleteRoom = (id: string) => db.query("DELETE FROM rooms WHERE id = ?").run(id);
/** Chats of a person, most recently active first (with member count for the "shared" icon). */
export const roomsOfUser = (userId: string) =>
  db.query(
    `SELECT r.*,
       COALESCE((SELECT MAX(created_at) FROM messages WHERE room_id = r.id), r.created_at) AS last_activity,
       (SELECT COUNT(*) FROM members WHERE room_id = r.id) AS member_count
     FROM rooms r JOIN members m ON m.room_id = r.id
     WHERE m.user_id = ? ORDER BY last_activity DESC`
  ).all(userId) as (Room & { last_activity: number; member_count: number })[];
export const isMember = (roomId: string, userId: string) =>
  !!db.query("SELECT 1 FROM members WHERE room_id = ? AND user_id = ?").get(roomId, userId);
export const membersOf = (roomId: string) =>
  db.query(
    `SELECT u.id, u.name, u.email FROM members m JOIN users u ON u.id = m.user_id
     WHERE m.room_id = ? ORDER BY m.added_at`
  ).all(roomId) as User[];
export const addMember = (roomId: string, userId: string) =>
  db.query("INSERT OR IGNORE INTO members (room_id, user_id, added_at) VALUES (?, ?, ?)")
    .run(roomId, userId, Date.now());
export const removeMember = (roomId: string, userId: string) =>
  db.query("DELETE FROM members WHERE room_id = ? AND user_id = ?").run(roomId, userId);

// ---- messages ----
export function addMessage(m: Omit<Message, "id" | "created_at"> & { id?: string }): Message {
  const msg: Message = { ...m, id: m.id ?? newId(), created_at: Date.now() };
  db.query(
    "INSERT INTO messages (id, room_id, user_id, kind, text, created_at, model, attachments, preview_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(msg.id, msg.room_id, msg.user_id, msg.kind, msg.text, msg.created_at, msg.model ?? null, msg.attachments ?? null, msg.preview_id ?? null);
  return msg;
}
export const lastMessage = (roomId: string) =>
  db.query("SELECT * FROM messages WHERE room_id = ? ORDER BY created_at DESC LIMIT 1").get(roomId) as Message | null;
export const deleteMessage = (id: string) => db.query("DELETE FROM messages WHERE id = ?").run(id);
export const countMessages = (roomId: string, kind: Message["kind"]) =>
  (db.query("SELECT COUNT(*) AS n FROM messages WHERE room_id = ? AND kind = ?").get(roomId, kind) as { n: number }).n;

// ---- previews (3D models / HTML views written by the AI) ----
export function addPreview(p: Omit<Preview, "id" | "created_at">): Preview {
  const created_at = Date.now();
  const { lastInsertRowid } = db.query("INSERT INTO previews (room_id, kind, title, code, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(p.room_id, p.kind, p.title, p.code, created_at);
  return { ...p, id: Number(lastInsertRowid), created_at };
}
export const listPreviews = (roomId: string) =>
  db.query("SELECT id, kind, title, created_at FROM previews WHERE room_id = ? ORDER BY id DESC")
    .all(roomId) as Omit<Preview, "room_id" | "code">[];
export const getPreview = (roomId: string, id: number) =>
  db.query("SELECT * FROM previews WHERE room_id = ? AND id = ?").get(roomId, id) as Preview | null;
export const previewMeta = (roomId: string, id: number) =>
  db.query("SELECT id, kind, title FROM previews WHERE room_id = ? AND id = ?").get(roomId, id) as
    | Pick<Preview, "id" | "kind" | "title">
    | null;
export const latestPreview = (roomId: string) =>
  db.query("SELECT * FROM previews WHERE room_id = ? ORDER BY id DESC LIMIT 1").get(roomId) as Preview | null;

// ---- files ----
export function addFile(f: Omit<FileRecord, "id" | "created_at">): FileRecord {
  const file: FileRecord = { ...f, id: newId(), created_at: Date.now() };
  db.query(
    "INSERT INTO files (id, room_id, user_id, name, mime, size, kind, text, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(file.id, file.room_id, file.user_id, file.name, file.mime, file.size, file.kind, file.text, file.data, file.created_at);
  return file;
}
export const getFile = (roomId: string, id: string) =>
  db.query("SELECT * FROM files WHERE room_id = ? AND id = ?").get(roomId, id) as FileRecord | null;
export const fileMeta = (roomId: string, id: string) =>
  db.query("SELECT id, name, mime, size, kind FROM files WHERE room_id = ? AND id = ?").get(roomId, id) as
    | Pick<FileRecord, "id" | "name" | "mime" | "size" | "kind">
    | null;
export const recentMessages = (roomId: string, limit = 200) =>
  (db.query("SELECT * FROM messages WHERE room_id = ? ORDER BY created_at DESC LIMIT ?")
    .all(roomId, limit) as Message[]).reverse();

// ---- document state ----
export const loadDocState = (roomId: string) =>
  (db.query("SELECT state FROM docs WHERE room_id = ?").get(roomId) as { state: Uint8Array } | null)?.state;
export const saveDocState = (roomId: string, state: Uint8Array) =>
  db.query(
    `INSERT INTO docs (room_id, state, updated_at) VALUES (?1, ?2, ?3)
     ON CONFLICT(room_id) DO UPDATE SET state = ?2, updated_at = ?3`
  ).run(roomId, state, Date.now());

// ---- versions ----
export function addVersion(v: Omit<Version, "id" | "created_at">): Version {
  const created_at = Date.now();
  const { lastInsertRowid } = db.query(
    "INSERT INTO versions (room_id, html, author_id, author_label, summary, created_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(v.room_id, v.html, v.author_id, v.author_label, v.summary, created_at);
  return { ...v, id: Number(lastInsertRowid), created_at };
}
export const listVersions = (roomId: string) =>
  db.query(
    "SELECT id, room_id, author_id, author_label, summary, created_at FROM versions WHERE room_id = ? ORDER BY id DESC"
  ).all(roomId) as Omit<Version, "html">[];
export const getVersion = (roomId: string, id: number) =>
  db.query("SELECT * FROM versions WHERE room_id = ? AND id = ?").get(roomId, id) as Version | null;
