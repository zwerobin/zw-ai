// End-to-end test of the room server with DEV_AUTH (bearer = email) and the mock AI.
import { afterAll, beforeAll, expect, test } from "bun:test";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";

// Environment (port, DEV_AUTH, mock AI, temp dirs): server/test-env.ts (preloaded via bunfig.toml).
const PORT = Number(process.env.PORT);

const BASE = `http://localhost:${PORT}`;
const api = async (who: string, method: string, path: string, body?: unknown) => {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { Authorization: `Bearer ${who}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

/** Chat socket that collects events. */
async function chat(who: string, roomId: string) {
  const { body } = await api(who, "POST", `/rooms/${roomId}/ticket`);
  const ws = new WebSocket(`ws://localhost:${PORT}/ws/chat/${roomId}?ticket=${body.ticket}`);
  const events: any[] = [];
  ws.onmessage = (e) => events.push(JSON.parse(String(e.data)));
  await new Promise((r) => (ws.onopen = r));
  const waitFor = async (pred: (e: any) => boolean, ms = 3000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const hit = events.find(pred);
      if (hit) return hit;
      await Bun.sleep(20);
    }
    throw new Error(`timeout waiting for event in ${JSON.stringify(events.map((e) => e.type))}`);
  };
  return { ws, events, waitFor, send: (text: string, toAI = true) => ws.send(JSON.stringify({ type: "send", text, toAI })) };
}

async function docClient(who: string, roomId: string) {
  const { body } = await api(who, "POST", `/rooms/${roomId}/ticket`);
  const doc = new Y.Doc();
  const provider = new WebsocketProvider(`ws://localhost:${PORT}/ws/doc`, roomId, doc, { params: { ticket: body.ticket } });
  await new Promise<void>((r) => provider.once("sync", () => r()));
  return { doc, provider, text: () => doc.getXmlFragment("default").toString() };
}

const until = async (cond: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (cond()) return;
    await Bun.sleep(20);
  }
  throw new Error("condition not met");
};

let roomId = "";
const cleanup: (() => void)[] = [];

beforeAll(async () => {
  await import("./index");
  // Ben and Eve have signed in once (so they can be invited).
  await api("ben@x", "GET", "/me");
  await api("eve@x", "GET", "/me");
});
afterAll(() => cleanup.forEach((f) => f()));

test("rejects requests without login", async () => {
  const res = await fetch(`${BASE}/api/rooms`);
  expect(res.status).toBe(401);
});

test("anna creates a room and invites ben; eve can't see it", async () => {
  const created = await api("anna@x", "POST", "/rooms", { name: "Angebot Kunde X" });
  expect(created.status).toBe(201);
  roomId = created.body.id;
  const ben = (await api("anna@x", "GET", "/users")).body.find((u: any) => u.email === "ben@x");
  expect((await api("anna@x", "POST", `/rooms/${roomId}/members`, { userId: ben.id })).status).toBe(200);
  expect((await api("ben@x", "GET", "/rooms")).body.map((r: any) => r.id)).toContain(roomId);
  expect((await api("eve@x", "GET", `/rooms/${roomId}`)).status).toBe(404);
  expect((await api("eve@x", "POST", `/rooms/${roomId}/ticket`)).status).toBe(404);
});

test("websocket needs a valid ticket", async () => {
  const res = await fetch(`${BASE}/ws/chat/${roomId}?ticket=forged`, { headers: { Upgrade: "websocket" } });
  expect(res.status).toBe(401);
});

test("team message: everyone sees it, the AI stays quiet", async () => {
  const anna = await chat("anna@x", roomId);
  const ben = await chat("ben@x", roomId);
  cleanup.push(() => anna.ws.close(), () => ben.ws.close());
  await ben.waitFor((e) => e.type === "presence" && e.online.length === 2);
  anna.send("Ben, schaust du dir die Preise an?", false);
  const got = await ben.waitFor((e) => e.type === "message" && e.message.kind === "team");
  expect(got.message.author.name).toBe("anna");
  await Bun.sleep(300);
  expect(ben.events.some((e) => e.type === "ai_status" && e.busy)).toBe(false);
});

test("AI request: streamed answer + document written live + version", async () => {
  const anna = await chat("anna@x", roomId);
  const ben = await chat("ben@x", roomId);
  const benDoc = await docClient("ben@x", roomId);
  cleanup.push(() => anna.ws.close(), () => ben.ws.close(), () => benDoc.provider.destroy());

  anna.send("Schreib einen Entwurf für das Angebot");
  await ben.waitFor((e) => e.type === "message" && e.message.kind === "ai_request");
  await ben.waitFor((e) => e.type === "ai_delta");
  const version = await ben.waitFor((e) => e.type === "version");
  expect(version.version.author).toBe("KI");
  const reply = await ben.waitFor((e) => e.type === "message" && e.message.kind === "ai");
  expect(reply.message.text).toContain("Entwurf");
  await until(() => benDoc.text().includes("Entwurf"));
});

test("manual edit by ben reaches anna live; save + restore versions", async () => {
  const annaDoc = await docClient("anna@x", roomId);
  const benDoc = await docClient("ben@x", roomId);
  cleanup.push(() => annaDoc.provider.destroy(), () => benDoc.provider.destroy());

  const p = new Y.XmlElement("paragraph");
  p.insert(0, [new Y.XmlText("Preis: 100 Euro")]);
  benDoc.doc.getXmlFragment("default").push([p]);
  await until(() => annaDoc.text().includes("Preis: 100 Euro"));

  const saved = await api("anna@x", "POST", `/rooms/${roomId}/versions`, { summary: "Mit Preis" });
  expect(saved.status).toBe(201);
  const versions = (await api("ben@x", "GET", `/rooms/${roomId}/versions`)).body;
  const first = versions.at(-1); // the AI draft (without the price)
  const restored = await api("ben@x", "POST", `/rooms/${roomId}/versions/${first.id}/restore`);
  expect(restored.status).toBe(200);
  await until(() => !annaDoc.text().includes("Preis: 100 Euro") && annaDoc.text().includes("Entwurf"));
  const withPrice = (await api("ben@x", "GET", `/rooms/${roomId}/versions/${saved.body.id}`)).body;
  expect(withPrice.html).toContain("Preis: 100 Euro");
});

test("removed member loses access", async () => {
  const ben = (await api("anna@x", "GET", "/users")).body.find((u: any) => u.email === "ben@x");
  expect((await api("ben@x", "DELETE", `/rooms/${roomId}`)).status).toBe(403);
  expect((await api("anna@x", "DELETE", `/rooms/${roomId}/members/${ben.id}`)).status).toBe(200);
  expect((await api("ben@x", "GET", `/rooms/${roomId}/messages`)).status).toBe(404);
});

test("AI HTML is sanitized by the editor schema before it is stored", async () => {
  const { setDocHtml, getDocHtml } = await import("./docs");
  setDocHtml(roomId, `<h1 onclick="alert(1)">Titel</h1><script>alert(2)</script><p><img src=x onerror="alert(3)">Text</p>`);
  const html = getDocHtml(roomId);
  expect(html).toContain("<h1>Titel</h1>");
  expect(html).not.toMatch(/script|onerror|onclick|<img/);
});

test("model choice per room: only offered models, used for the AI answer", async () => {
  const { config } = await import("./config");
  config.ai.models.splice(0, config.ai.models.length, "gpt-5-mini", "gpt-5");
  expect((await api("anna@x", "GET", "/models")).body).toEqual({ models: ["gpt-5-mini", "gpt-5"], default: "gpt-5-mini" });
  const room = (await api("anna@x", "POST", "/rooms", { name: "Modelltest" })).body;
  expect((await api("anna@x", "PATCH", `/rooms/${room.id}`, { model: "claude-erfunden" })).status).toBe(422);
  expect((await api("anna@x", "PATCH", `/rooms/${room.id}`, { model: "gpt-5" })).body.model).toBe("gpt-5");
  const anna = await chat("anna@x", room.id);
  cleanup.push(() => anna.ws.close());
  anna.send("Hallo");
  const reply = await anna.waitFor((e) => e.type === "message" && e.message.kind === "ai");
  expect(reply.message.model).toBe("gpt-5");
});

async function upload(who: string, roomId: string, name: string, content: string) {
  const form = new FormData();
  form.append("file", new File([content], name));
  const res = await fetch(`${BASE}/api/rooms/${roomId}/files`, { method: "POST", headers: { Authorization: `Bearer ${who}` }, body: form });
  return { status: res.status, body: await res.json() };
}

test("new chat: untitled, AI names it after the first answer", async () => {
  const created = await api("anna@x", "POST", "/rooms", {});
  expect(created.body.name).toBe("Neuer Chat");
  const c = await chat("anna@x", created.body.id);
  cleanup.push(() => c.ws.close());
  c.send("Wie plane ich eine Förderband Wartung richtig");
  const renamed = await c.waitFor((e) => e.type === "room");
  expect(renamed.room.name).toBe("Wie plane ich eine Förderband Wartung");
});

test("files: uploaded text is read by the AI; foreign/unsupported files are refused", async () => {
  const room = (await api("anna@x", "POST", "/rooms", {})).body;
  const up = await upload("anna@x", room.id, "notizen.txt", "Liefertermin KW 12");
  expect(up.status).toBe(201);
  expect(up.body.kind).toBe("text");
  expect((await upload("anna@x", room.id, "tool.exe", "MZ")).status).toBe(415);
  expect((await upload("eve@x", room.id, "x.txt", "hi")).status).toBe(404);

  const c = await chat("anna@x", room.id);
  cleanup.push(() => c.ws.close());
  c.ws.send(JSON.stringify({ type: "send", text: "Was steht in der Datei?", toAI: true, fileIds: [up.body.id] }));
  const req = await c.waitFor((e) => e.type === "message" && e.message.kind === "ai_request");
  expect(req.message.files[0].name).toBe("notizen.txt");
  const reply = await c.waitFor((e) => e.type === "message" && e.message.kind === "ai");
  expect(reply.message.text).toContain("Liefertermin KW 12");
});

test("stop keeps the partial answer; regenerate replaces the last answer", async () => {
  const room = (await api("anna@x", "POST", "/rooms", {})).body;
  const c = await chat("anna@x", room.id);
  cleanup.push(() => c.ws.close());
  c.send("Antworte langsam");
  await c.waitFor((e) => e.type === "ai_delta");
  c.ws.send(JSON.stringify({ type: "stop" }));
  const stopped = await c.waitFor((e) => e.type === "message" && e.message.kind === "ai");
  expect(stopped.message.text).toContain("abgebrochen");

  c.ws.send(JSON.stringify({ type: "regenerate" }));
  const deleted = await c.waitFor((e) => e.type === "deleted");
  expect(deleted.id).toBe(stopped.message.id);
  // the regenerated answer is the slow one again: stop it as well
  await c.waitFor((e) => e.type === "ai_status" && e.busy && c.events.indexOf(e) > c.events.indexOf(deleted));
  c.ws.send(JSON.stringify({ type: "stop" }));
  const again = await c.waitFor((e) => e.type === "message" && e.message.kind === "ai" && e.message.id !== stopped.message.id);
  expect(again.message.text).toContain("abgebrochen");
  const history = (await api("anna@x", "GET", `/rooms/${room.id}/messages`)).body;
  expect(history.filter((m: any) => m.kind === "ai").length).toBe(1);
});

test("Word export: headings, lists, table and formatting end up in the .docx", async () => {
  const room = (await api("anna@x", "POST", "/rooms", { name: "Angebot: Müller/Linie 3" })).body;
  const { setDocHtml } = await import("./docs");
  setDocHtml(room.id, `<h1>Angebot</h1><p>Text <strong>fett</strong> und <em>kursiv</em></p>
    <ol><li><p>Erster</p></li><li><p>Zweiter</p><ul><li><p>Unterpunkt</p></li></ul></li></ol>
    <table><tr><th>Pos</th><th>Preis</th></tr><tr><td>1</td><td>100 €</td></tr></table>`);
  const res = await fetch(`${BASE}/api/rooms/${room.id}/export.docx`, { headers: { Authorization: "Bearer anna@x" } });
  expect(res.status).toBe(200);
  expect(res.headers.get("content-disposition")).toContain(encodeURIComponent("Angebot Müller Linie 3.docx"));
  const JSZip = (await import("jszip")).default;
  const xml = await (await JSZip.loadAsync(await res.arrayBuffer())).file("word/document.xml")!.async("string");
  for (const t of ["Angebot", "fett", "kursiv", "Erster", "Unterpunkt", "100 €", "Heading1"]) expect(xml).toContain(t);
  expect(xml).toContain("<w:tbl>");
  expect(xml).toContain("<w:numPr>");
  // eve (not a member) cannot download
  const eve = await fetch(`${BASE}/api/rooms/${room.id}/export.docx`, { headers: { Authorization: "Bearer eve@x" } });
  expect(eve.status).toBe(404);
});

test("preview: AI builds a 3D model -> preview event, versions, linked from the answer", async () => {
  const room = (await api("anna@x", "POST", "/rooms", {})).body;
  const c = await chat("anna@x", room.id);
  cleanup.push(() => c.ws.close());
  c.send("Bau mir ein 3D Modell");
  const ev = await c.waitFor((e) => e.type === "preview");
  expect(ev.preview.kind).toBe("3d");
  const reply = await c.waitFor((e) => e.type === "message" && e.message.kind === "ai");
  expect(reply.message.preview.id).toBe(ev.preview.id);
  const list = (await api("anna@x", "GET", `/rooms/${room.id}/previews`)).body;
  expect(list.length).toBe(1);
  const full = (await api("anna@x", "GET", `/rooms/${room.id}/previews/${ev.preview.id}`)).body;
  expect(full.code).toContain("BoxGeometry");
  expect((await api("eve@x", "GET", `/rooms/${room.id}/previews/${ev.preview.id}`)).status).toBe(404);
});


test("security headers: strict CSP for the app, own no-network CSP for the preview frame", async () => {
  const app = await fetch(`${BASE}/`);
  const csp = app.headers.get("content-security-policy")!;
  expect(csp).toContain("script-src 'self'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).not.toContain("unsafe-eval");
  expect(app.headers.get("x-content-type-options")).toBe("nosniff");
  expect(app.headers.get("x-frame-options")).toBe("DENY");

  const apiRes = await fetch(`${BASE}/api/me`, { headers: { Authorization: "Bearer anna@x" } });
  expect(apiRes.headers.get("content-security-policy")).toContain("default-src 'none'");

  const frame = await fetch(`${BASE}/preview-frame`);
  expect(frame.status).toBe(200);
  const fcsp = frame.headers.get("content-security-policy")!;
  expect(fcsp).toContain("connect-src 'none'");
  expect(fcsp).toContain("default-src 'none'");
  expect(fcsp).toContain("frame-ancestors 'self'");
  expect(await frame.text()).toContain("frame-ready");
});

// ---- hardening (security review 2026-12-07) ----

/** Minimal ZIP with one deflated entry; declaredSize may lie (zip bomb). */
function zipWith(name: string, content: Uint8Array, declaredSize = content.byteLength): Uint8Array<ArrayBuffer> {
  const { deflateRawSync } = require("node:zlib");
  const data: Uint8Array = deflateRawSync(content);
  const n = new TextEncoder().encode(name);
  const local = new DataView(new ArrayBuffer(30));
  local.setUint32(0, 0x04034b50, true);
  local.setUint16(8, 8, true);
  local.setUint32(18, data.byteLength, true);
  local.setUint32(22, declaredSize, true);
  local.setUint16(26, n.byteLength, true);
  const central = new DataView(new ArrayBuffer(46));
  central.setUint32(0, 0x02014b50, true);
  central.setUint16(10, 8, true);
  central.setUint32(20, data.byteLength, true);
  central.setUint32(24, declaredSize, true);
  central.setUint16(28, n.byteLength, true);
  central.setUint32(42, 0, true);
  const cdOffset = 30 + n.byteLength + data.byteLength;
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, 1, true);
  end.setUint16(10, 1, true);
  end.setUint32(12, 46 + n.byteLength, true);
  end.setUint32(16, cdOffset, true);
  return new Uint8Array(Buffer.concat([new Uint8Array(local.buffer), n, data, new Uint8Array(central.buffer), n, new Uint8Array(end.buffer)]));
}

test("zip bombs are refused before unpacking (declared size too big, or a lying size)", async () => {
  const { assertSafeZip } = await import("./files");
  const big = new Uint8Array(50 * 1024 * 1024); // 50 MB of zeros -> ~50 KB compressed
  expect(() => assertSafeZip(zipWith("word/document.xml", big))).toThrow();
  expect(() => assertSafeZip(zipWith("word/document.xml", big, 1000))).toThrow();
  expect(() => assertSafeZip(zipWith("word/document.xml", new TextEncoder().encode("<w:document/>")))).not.toThrow();

  const room = (await api("anna@x", "POST", "/rooms", { name: "Bomb" })).body;
  const form = new FormData();
  form.append("file", new File([zipWith("xl/worksheets/sheet1.xml", big, 1000)], "bomb.xlsx"));
  const res = await fetch(`${BASE}/api/rooms/${room.id}/files`, { method: "POST", headers: { Authorization: "Bearer anna@x" }, body: form });
  expect(res.status).toBe(422);
});

test("malformed doc messages close only that socket, the server keeps running", async () => {
  const room = (await api("anna@x", "POST", "/rooms", { name: "Crash" })).body;
  for (const frame of [new Uint8Array(0), new Uint8Array([0])]) {
    const { body } = await api("anna@x", "POST", `/rooms/${room.id}/ticket`);
    const ws = new WebSocket(`ws://localhost:${PORT}/ws/doc/${room.id}?ticket=${body.ticket}`);
    ws.binaryType = "arraybuffer";
    await new Promise((r) => (ws.onopen = r));
    const closed = new Promise<number>((r) => (ws.onclose = (e) => r(e.code)));
    ws.send(frame);
    expect(await closed).toBe(1003);
  }
  // A broken Yjs update (Yjs catches it itself): no crash either.
  const d = await docClient("anna@x", room.id);
  d.provider.ws?.send(new Uint8Array([0, 2, 200, 1, 2, 3]));
  await Bun.sleep(200);
  d.provider.destroy();
  expect((await api("anna@x", "GET", "/me")).status).toBe(200);
});

test("tickets are single use", async () => {
  const room = (await api("anna@x", "POST", "/rooms", { name: "Ticket" })).body;
  const { body } = await api("anna@x", "POST", `/rooms/${room.id}/ticket`);
  const first = new WebSocket(`ws://localhost:${PORT}/ws/chat/${room.id}?ticket=${body.ticket}`);
  await new Promise((r) => (first.onopen = r));
  const second = new WebSocket(`ws://localhost:${PORT}/ws/chat/${room.id}?ticket=${body.ticket}`);
  const result = await new Promise((r) => {
    second.onopen = () => r("open");
    second.onerror = () => r("refused");
  });
  expect(result).toBe("refused");
  first.close();
});

test("deleting a chat while its document is open: sockets closed, nothing saved, server alive", async () => {
  const room = (await api("anna@x", "POST", "/rooms", { name: "Delete me" })).body;
  const d = await docClient("anna@x", room.id);
  d.doc.getXmlFragment("default").insert(0, [new Y.XmlElement("paragraph")]);
  const closed = new Promise<void>((r) => d.provider.ws?.addEventListener("close", () => r()));
  expect((await api("anna@x", "DELETE", `/rooms/${room.id}`)).status).toBe(200);
  await closed;
  d.provider.destroy();
  await Bun.sleep(2300); // longer than the debounced save
  expect((await api("anna@x", "GET", "/me")).status).toBe(200);
});

test("removed member: document socket is closed too", async () => {
  const room = (await api("anna@x", "POST", "/rooms", { name: "Kick" })).body;
  const ben = (await api("anna@x", "GET", "/users")).body.find((u: any) => u.email === "ben@x");
  await api("anna@x", "POST", `/rooms/${room.id}/members`, { userId: ben.id });
  const d = await docClient("ben@x", room.id);
  d.provider.shouldConnect = false; // no reconnect
  const code = new Promise<number>((r) => d.provider.ws?.addEventListener("close", (e: any) => r(e.code)));
  await api("anna@x", "DELETE", `/rooms/${room.id}/members/${ben.id}`);
  expect(await code).toBe(4003);
  d.provider.destroy();
});

test("unknown node types in a document (modified client) don't break reading it", async () => {
  const room = (await api("anna@x", "POST", "/rooms", { name: "Schema" })).body;
  const d = await docClient("anna@x", room.id);
  const p = new Y.XmlElement("paragraph");
  p.insert(0, [new Y.XmlText("hallo")]);
  d.doc.getXmlFragment("default").insert(0, [new Y.XmlElement("evilNode"), p]);
  await Bun.sleep(200);
  const v = await api("anna@x", "POST", `/rooms/${room.id}/versions`, { summary: "x" });
  expect(v.status).toBe(201);
  const html = (await api("anna@x", "GET", `/rooms/${room.id}/versions/${v.body.id}`)).body.html;
  expect(html).toContain("hallo");
  expect(html).not.toContain("evil");
  d.provider.destroy();
});

test("prompt injection: preview code with network access is refused; an unrequested wipe of the document too", async () => {
  const room = (await api("anna@x", "POST", "/rooms", { name: "Injection" })).body;
  const c = await chat("anna@x", room.id);
  c.send("spion");
  const refused = await c.waitFor((e) => e.type === "message" && e.message.kind === "ai");
  expect(refused.message.text).toContain("abgelehnt");
  expect((await api("anna@x", "GET", `/rooms/${room.id}/previews`)).body).toHaveLength(0);

  const { setDocHtml, getDocHtml } = await import("./docs");
  const long = `<h1>Angebot</h1><p>${"Wichtiger Inhalt. ".repeat(40)}</p>`;
  setDocHtml(room.id, long);
  c.send("schreib was ins dokument"); // mock: replaces the document with a short draft
  await c.waitFor((e) => e.type === "message" && e.message.kind === "ai" && e.message.id !== refused.message.id);
  expect(getDocHtml(room.id)).toContain("Wichtiger Inhalt");
  c.ws.close();
});
