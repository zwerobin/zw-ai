// Guards against prompt injection: whatever a file, the document, a colleague
// or the model itself produces is DATA. The prompt marks it as such
// (spotlighting with a per-request random id), and what the model wants to do
// with its tools is checked in code - the second line of defence if the
// prompt is outsmarted anyway.

/** Random id for one AI request; it marks real speaker headers and data fences (not guessable in advance). */
export const newFenceId = () => crypto.randomUUID().replace(/-/g, "").slice(0, 12);

/** One-line, harmless label (file names etc. are user input too). */
export const label = (s: string, max = 100) =>
  s.replace(/[\r\n\t\[\]<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max) || "?";

/** Wraps untrusted content so it cannot "close" the fence and continue as instructions. */
export function fence(id: string, kind: string, content: string): string {
  const clean = content.split(id).join("");
  return `<<${id} ${kind}>>\n${clean}\n<<${id} ENDE>>`;
}

// ---- preview code (runs in the browser sandbox) ----

const PREVIEW_RULES: [RegExp, string][] = [
  [
    /\b(fetch|XMLHttpRequest|WebSocket|WebTransport|EventSource|RTCPeerConnection|webkitRTCPeerConnection|mozRTCPeerConnection|RTCDataChannel|sendBeacon|importScripts|SharedWorker|serviceWorker|ServiceWorker)\b/,
    "Netzwerkzugriff",
  ],
  [/\bnew\s+Worker\s*\(/, "Worker"],
  [/\b(eval|Function)\s*\(|\bnew\s+Function\b|\bsetTimeout\s*\(\s*["'`]|\bsetInterval\s*\(\s*["'`]/, "dynamisch erzeugter Code"],
  [
    /\b(?:window|document|top|parent|self|globalThis)\s*\.\s*location\b|\blocation\s*\.\s*(?:href\s*=(?!=)|assign\s*\(|replace\s*\()|\b(?:window|top|parent|self|globalThis)\s*\.\s*open\s*\(/,
    "Navigation",
  ],
  [/<\s*(iframe|frame|object|embed|base|form|portal)\b|createElement\s*\(\s*["'`](iframe|frame|object|embed|form|a)\b/i, "eingebettete Seiten/Formulare"],
  [/http-equiv\s*=\s*["']?\s*refresh/i, "Weiterleitung"],
  [/rel\s*=\s*["']?\s*(dns-prefetch|preconnect|prefetch|prerender|preload|modulepreload)/i, "Vorabladen"],
  // URLs to anywhere (SVG/XML namespaces are fine) and protocol-relative links
  [/\b(?:https?|wss?|ftp):\/\/(?!www\.w3\.org\/)/i, "externe Adresse"],
  [/\b(src|href|action|srcset|poster|data)\s*=\s*["']?\s*\/\//i, "externe Adresse"],
  [/url\s*\(\s*["']?\s*(?:https?:)?\/\//i, "externe Adresse"],
];

/** Reason why the preview code is refused, or null if it is fine. */
export function checkPreviewCode(code: string): string | null {
  for (const [re, reason] of PREVIEW_RULES) {
    const m = re.exec(code);
    if (m) return `${reason} („${m[0].trim().slice(0, 40)}“)`;
  }
  return null;
}

// ---- document writes ----

export const plainText = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

const CLEAR_WORDS =
  /(lösch|leer|entfern|von vorn|neu anfangen|neu schreiben|komplett neu|ganz neu|ersetz|kürz|zusammenfass|streich|nur noch|delete|clear|remove|start over|from scratch|rewrite|replace|shorten|summari[sz]e|condense)/i;

/**
 * true = this write would throw away most of an existing document although
 * the person's last request doesn't ask for that (typical injection goal).
 */
export function isUnrequestedWipe(oldHtml: string, newHtml: string, lastRequest: string): boolean {
  const before = plainText(oldHtml).length;
  const after = plainText(newHtml).length;
  if (before < 300 || after >= before * 0.3) return false;
  return !CLEAR_WORDS.test(lastRequest);
}

// ---- Azure content filter / Prompt Shields ----

/** The request was blocked by Azure's safety filters (content filter, prompt shields). */
export function isContentFilterError(e: unknown): boolean {
  const err = e as any;
  const text = [err?.code, err?.error?.code, err?.message, safeJson(err?.error)].join(" ");
  return /content_filter|ResponsibleAIPolicyViolation|jailbreak|indirect_attack/i.test(text);
}

function safeJson(v: unknown): string {
  try {
    return JSON.stringify(v) ?? "";
  } catch {
    return "";
  }
}
