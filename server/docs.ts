// Shared documents: one Yjs document per room, synced to the browsers with the
// y-websocket protocol (TipTap Collaboration on the client). The server can
// read the document as HTML (for the AI) and replace it (AI writes, restoring
// a version) in the same format the editor uses.
import { getSchema } from "@tiptap/core";
import { generateHTML, generateJSON } from "@tiptap/html";
import { TableKit } from "@tiptap/extension-table";
import StarterKit from "@tiptap/starter-kit";
import { prosemirrorJSONToYXmlFragment, yXmlFragmentToProsemirrorJSON } from "@tiptap/y-tiptap";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import { loadDocState, saveDocState } from "./db";

/** Must match the editor's extensions (web/DocPanel.tsx) - same document schema. */
export const extensions = [StarterKit.configure({ undoRedo: false } as any), TableKit];
const schema = getSchema(extensions);
export const FRAGMENT = "default";

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;

/** Minimal socket interface (Bun ServerWebSocket satisfies it). */
export interface DocSocket {
  send(data: Uint8Array): unknown;
  close(code?: number, reason?: string): unknown;
  data: { user: { id: string } };
}

/** Larger sync messages are refused (normal edits are a few KB; a pasted long text maybe a few 100 KB). */
export const MAX_DOC_MESSAGE_BYTES = 2 * 1024 * 1024;

interface RoomDoc {
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  conns: Map<DocSocket, Set<number>>; // socket -> awareness client ids it controls
  saveTimer?: ReturnType<typeof setTimeout>;
}

const rooms = new Map<string, RoomDoc>();

function persist(roomId: string, rd: RoomDoc) {
  clearTimeout(rd.saveTimer);
  try {
    saveDocState(roomId, Y.encodeStateAsUpdate(rd.doc));
  } catch (e) {
    // e.g. the room was deleted meanwhile - never take the server down for it
    console.error(`Saving document of ${roomId} failed:`, e);
  }
}

function getRoomDoc(roomId: string): RoomDoc {
  let rd = rooms.get(roomId);
  if (rd) return rd;

  const doc = new Y.Doc();
  const saved = loadDocState(roomId);
  if (saved) Y.applyUpdate(doc, saved);
  const awareness = new awarenessProtocol.Awareness(doc);
  awareness.setLocalState(null); // the server itself has no cursor
  rd = { doc, awareness, conns: new Map() };
  const current = rd;

  doc.on("update", (update: Uint8Array, origin: unknown) => {
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MESSAGE_SYNC);
    syncProtocol.writeUpdate(enc, update);
    const msg = encoding.toUint8Array(enc);
    for (const conn of current.conns.keys()) if (conn !== origin) conn.send(msg);
    // Debounced save; also saved when the last person leaves.
    clearTimeout(current.saveTimer);
    current.saveTimer = setTimeout(() => persist(roomId, current), 2000);
  });

  awareness.on("update", ({ added, updated, removed }: any, origin: unknown) => {
    const changed = [...added, ...updated, ...removed];
    const controlled = origin ? current.conns.get(origin as DocSocket) : undefined;
    if (controlled) {
      for (const id of added) controlled.add(id);
      for (const id of removed) controlled.delete(id);
    }
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(awareness, changed));
    const msg = encoding.toUint8Array(enc);
    for (const conn of current.conns.keys()) conn.send(msg);
  });

  rooms.set(roomId, rd);
  return rd;
}

export function openDocConnection(roomId: string, conn: DocSocket): void {
  const rd = getRoomDoc(roomId);
  rd.conns.set(conn, new Set());
  // Send our state (sync step 1) and the current cursors.
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, MESSAGE_SYNC);
  syncProtocol.writeSyncStep1(enc, rd.doc);
  conn.send(encoding.toUint8Array(enc));
  const states = rd.awareness.getStates();
  if (states.size > 0) {
    const aw = encoding.createEncoder();
    encoding.writeVarUint(aw, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(aw, awarenessProtocol.encodeAwarenessUpdate(rd.awareness, [...states.keys()]));
    conn.send(encoding.toUint8Array(aw));
  }
}

/** Throws on malformed input - the caller closes that socket. */
export function handleDocMessage(roomId: string, conn: DocSocket, data: Uint8Array): void {
  if (data.byteLength === 0 || data.byteLength > MAX_DOC_MESSAGE_BYTES) throw new Error("invalid doc message size");
  const rd = rooms.get(roomId);
  if (!rd || !rd.conns.has(conn)) throw new Error("doc socket not open");
  const decoder = decoding.createDecoder(data);
  const enc = encoding.createEncoder();
  const type = decoding.readVarUint(decoder);
  if (type === MESSAGE_SYNC) {
    encoding.writeVarUint(enc, MESSAGE_SYNC);
    syncProtocol.readSyncMessage(decoder, enc, rd.doc, conn);
    if (encoding.length(enc) > 1) conn.send(encoding.toUint8Array(enc));
  } else if (type === MESSAGE_AWARENESS) {
    awarenessProtocol.applyAwarenessUpdate(rd.awareness, decoding.readVarUint8Array(decoder), conn);
  }
}

export function closeDocConnection(roomId: string, conn: DocSocket): void {
  const rd = rooms.get(roomId);
  if (!rd) return;
  const controlled = rd.conns.get(conn);
  rd.conns.delete(conn);
  if (controlled?.size) awarenessProtocol.removeAwarenessStates(rd.awareness, [...controlled], null);
  releaseIfIdle(roomId);
}

/** Saves and unloads a room's document when nobody has it open. */
function releaseIfIdle(roomId: string): void {
  const rd = rooms.get(roomId);
  if (!rd || rd.conns.size > 0) return;
  persist(roomId, rd);
  rd.awareness.destroy();
  rd.doc.destroy();
  rooms.delete(roomId);
}

/** Closes the document sockets of someone removed from a chat (they must not keep receiving edits). */
export function closeDocConnectionsOf(roomId: string, userId: string): void {
  const rd = rooms.get(roomId);
  if (!rd) return;
  for (const conn of [...rd.conns.keys()]) if (conn.data.user.id === userId) conn.close(4003, "removed from room");
}

/** Room deleted: close all document sockets and forget the document WITHOUT saving it. */
export function dropDoc(roomId: string): void {
  const rd = rooms.get(roomId);
  if (!rd) return;
  clearTimeout(rd.saveTimer);
  rooms.delete(roomId);
  for (const conn of [...rd.conns.keys()]) conn.close(4004, "room deleted");
  rd.conns.clear();
  rd.awareness.destroy();
  rd.doc.destroy();
}

/**
 * Members send raw Yjs updates, so the stored document may contain node/mark
 * types the editor schema doesn't know (a modified client). Those would make
 * HTML generation throw - drop them instead.
 */
function cleanJson(node: any): any {
  if (!node || typeof node !== "object" || !schema.nodes[node.type]) return null;
  const out: any = { ...node };
  if (Array.isArray(node.marks)) out.marks = node.marks.filter((m: any) => m && schema.marks[m?.type]);
  if (Array.isArray(node.content)) out.content = node.content.map(cleanJson).filter(Boolean);
  return out;
}

function readJson(roomId: string): any {
  const rd = getRoomDoc(roomId);
  try {
    return cleanJson(yXmlFragmentToProsemirrorJSON(rd.doc.getXmlFragment(FRAGMENT))) ?? { type: "doc", content: [] };
  } finally {
    releaseIfIdle(roomId); // not open in a browser: don't keep it in memory
  }
}

/** Current document as editor JSON (for the Word export). */
export function getDocJson(roomId: string): any {
  return readJson(roomId);
}

/** Current document as HTML (empty document -> ""). */
export function getDocHtml(roomId: string): string {
  const json = readJson(roomId);
  let html = "";
  try {
    html = json.content?.length ? generateHTML(json, extensions) : "";
  } catch (e) {
    console.error(`Document of ${roomId} could not be rendered:`, e);
  }
  return html === "<p></p>" ? "" : html;
}

/** Replaces the whole document (AI write, version restore); all editors update live. */
export function setDocHtml(roomId: string, html: string): void {
  const rd = getRoomDoc(roomId);
  const json = generateJSON(html || "<p></p>", extensions);
  const fragment = rd.doc.getXmlFragment(FRAGMENT);
  rd.doc.transact(() => {
    fragment.delete(0, fragment.length);
    prosemirrorJSONToYXmlFragment(schema, json, fragment);
  });
  persist(roomId, rd);
  releaseIfIdle(roomId);
}
