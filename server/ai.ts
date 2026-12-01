// The AI participant of a room: answers in the chat (streamed) and writes the
// shared document via the write_document tool. Uses the company's Azure model
// (OpenAI-compatible v1 endpoint).
import OpenAI from "openai";
import { config } from "./config";

export interface ChatTurn {
  kind: "ai_request" | "team" | "ai";
  author: string;
  text: string;
}

export interface AiContext {
  /** Azure deployment to use */
  model: string;
  roomName: string;
  participants: string[];
  documentHtml: string;
  history: ChatTurn[];
}

export interface AiHandlers {
  onDelta(text: string): void;
  /** Replaces the shared document; returns when applied. */
  writeDocument(html: string, summary: string): Promise<void>;
}

const client =
  config.ai.mock || !config.ai.baseUrl
    ? undefined
    : new OpenAI({
        baseURL: config.ai.baseUrl,
        apiKey: config.ai.apiKey,
        defaultHeaders: { "api-key": config.ai.apiKey },
      });

const today = () =>
  new Intl.DateTimeFormat("de-DE", { dateStyle: "full", timeZone: "Europe/Berlin" }).format(new Date());

function systemPrompt(ctx: AiContext): string {
  return [
    `Du bist der KI-Assistent im gemeinsamen Raum „${ctx.roomName}" der Firma. Heute ist ${today()}.`,
    `Teilnehmer: ${ctx.participants.join(", ")}. Nachrichten erscheinen als „Name: Text".`,
    `Nachrichten mit dem Präfix [Nur Team] sind Gespräche zwischen den Menschen: Du antwortest nicht darauf, ` +
      `nutzt sie aber als Kontext.`,
    `Zum Raum gehört ein gemeinsames Dokument (rechts neben dem Chat), das alle sehen und bearbeiten können.`,
    `Wenn jemand das Dokument erstellen oder ändern möchte, rufe write_document mit dem VOLLSTÄNDIGEN neuen ` +
      `Inhalt als HTML auf (erlaubt: h1-h3, p, strong, em, ul, ol, li, table, tr, th, td, blockquote, hr, code). ` +
      `Übernimm alle Teile, die nicht geändert werden sollen, unverändert - auch Änderungen, die Teilnehmer von ` +
      `Hand gemacht haben. Schreibe danach im Chat kurz, was du geändert hast; wiederhole das Dokument nicht im Chat.`,
    `Erfinde keine Preise, Termine, Zusagen oder Fakten. Was du nicht weißt, markiere im Dokument mit [OFFEN: …].`,
    `Antworte auf Deutsch, klar und knapp.`,
    ``,
    ctx.documentHtml
      ? `Aktuelles Dokument (HTML):\n${ctx.documentHtml}`
      : `Das Dokument ist noch leer.`,
  ].join("\n");
}

const TOOLS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "write_document",
      description:
        "Replaces the shared document with new content. Always pass the COMPLETE document, not only the changed part.",
      parameters: {
        type: "object",
        properties: {
          html: { type: "string", description: "The complete new document as HTML" },
          summary: { type: "string", description: "Short description of the change, e.g. 'Abschnitt Preise ergänzt'" },
        },
        required: ["html", "summary"],
      },
    },
  },
];

function historyMessages(ctx: AiContext): OpenAI.Chat.Completions.ChatCompletionMessageParam[] {
  return ctx.history.map((turn) =>
    turn.kind === "ai"
      ? { role: "assistant", content: turn.text }
      : { role: "user", content: `${turn.kind === "team" ? "[Nur Team] " : ""}${turn.author}: ${turn.text}` }
  );
}

/** Runs the AI for the latest request; returns the final chat text. */
export async function runAi(ctx: AiContext, handlers: AiHandlers): Promise<string> {
  if (!client) return runMock(ctx, handlers);

  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: systemPrompt(ctx) },
    ...historyMessages(ctx),
  ];
  let text = "";

  // A tool call is followed by one more round for the closing chat message.
  for (let round = 0; round < 3; round++) {
    const stream = await client.chat.completions.create({
      model: ctx.model,
      messages,
      tools: TOOLS,
      stream: true,
    });
    let roundText = "";
    const calls = new Map<number, { id: string; name: string; args: string }>();
    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta;
      if (!delta) continue;
      if (delta.content) {
        roundText += delta.content;
        handlers.onDelta(delta.content);
      }
      for (const tc of delta.tool_calls ?? []) {
        const call = calls.get(tc.index) ?? { id: "", name: "", args: "" };
        if (tc.id) call.id = tc.id;
        if (tc.function?.name) call.name += tc.function.name;
        if (tc.function?.arguments) call.args += tc.function.arguments;
        calls.set(tc.index, call);
      }
    }
    text += roundText;
    if (calls.size === 0) break;

    messages.push({
      role: "assistant",
      content: roundText || null,
      tool_calls: [...calls.values()].map((c) => ({
        id: c.id,
        type: "function" as const,
        function: { name: c.name, arguments: c.args },
      })),
    });
    for (const call of calls.values()) {
      let result = "ok";
      try {
        if (call.name !== "write_document") throw new Error(`unknown tool ${call.name}`);
        const args = JSON.parse(call.args || "{}");
        if (typeof args.html !== "string") throw new Error("html missing");
        await handlers.writeDocument(args.html, String(args.summary ?? "Dokument geändert"));
        result = "Dokument wurde aktualisiert.";
      } catch (e) {
        result = `Fehler: ${e instanceof Error ? e.message : e}`;
      }
      messages.push({ role: "tool", tool_call_id: call.id, content: result });
    }
    if (text && !text.endsWith("\n")) {
      text += "\n\n";
      handlers.onDelta("\n\n");
    }
  }
  return text.trim();
}

/** AI_MOCK=1: predictable behaviour for local development and tests. */
async function runMock(ctx: AiContext, handlers: AiHandlers): Promise<string> {
  const last = ctx.history.filter((t) => t.kind === "ai_request").at(-1);
  const request = last?.text ?? "";
  let reply = `(Mock) ${last?.author ?? "?"}, du hast geschrieben: ${request}`;
  if (/dokument|entwurf|schreib/i.test(request)) {
    await handlers.writeDocument(`<h1>Entwurf</h1><p>${escapeHtml(request)}</p>`, "Entwurf erstellt");
    reply = "(Mock) Ich habe einen Entwurf ins Dokument geschrieben.";
  }
  for (const part of reply.match(/.{1,12}/g) ?? []) handlers.onDelta(part);
  return reply;
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
