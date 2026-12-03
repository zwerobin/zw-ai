import { useEffect, useMemo, useRef, useState } from "react";
import { api, type Preview } from "./api";

/**
 * Shows a 3D model / HTML view the AI built - in a fully isolated frame:
 *  - sandbox="allow-scripts" WITHOUT allow-same-origin: own opaque origin, no
 *    access to this app, its login, cookies or storage
 *  - Content-Security-Policy: no network at all (no fetch, no external
 *    scripts/images), so the code cannot send data anywhere
 *  - talks to the app only via postMessage (ready / error / STL data)
 */
const CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

let runtimePromise: Promise<string> | null = null;
const loadRuntime = () =>
  (runtimePromise ??= fetch("/preview-runtime.js").then((r) => {
    if (!r.ok) throw new Error("Vorschau-Laufzeit nicht gefunden");
    return r.text();
  }));

const inlineScript = (js: string) => `<script>${js.replace(/<\/script/gi, "<\\/script")}</script>`;
const head = (runtime: string) =>
  `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}">${inlineScript(runtime)}`;

function buildSrcdoc(kind: "3d" | "html", code: string, runtime: string): string {
  if (kind === "3d") {
    return `<!doctype html><html><head>${head(runtime)}<style>html,body{margin:0;height:100%;overflow:hidden}canvas{display:block}</style></head><body>${inlineScript(
      `ZW.view3d(${JSON.stringify(code)})`
    )}</body></html>`;
  }
  // HTML view: our CSP + runtime go first, before anything of the AI's page.
  const m = /<head[^>]*>/i.exec(code);
  return m ? code.replace(m[0], `${m[0]}${head(runtime)}`) : `<!doctype html><html><head>${head(runtime)}</head><body>${code}</body></html>`;
}

const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim() || "Modell";

export function PreviewPanel({ roomId, previews, selectedId, onSelect, onClose, onAskFix }: {
  roomId: string;
  previews: Preview[];
  selectedId: number | null;
  onSelect(id: number): void;
  onClose(): void;
  onAskFix(text: string): void;
}) {
  const current = previews.find((p) => p.id === selectedId) ?? previews[0];
  const [code, setCode] = useState<string | null>(null);
  const [runtime, setRuntime] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    loadRuntime().then(setRuntime).catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!current) return;
    setCode(null);
    setError(null);
    setInfo(null);
    api<Preview & { code: string }>("GET", `/rooms/${roomId}/previews/${current.id}`)
      .then((p) => setCode(p.code))
      .catch((e) => setError(e.message));
  }, [roomId, current?.id]);

  const srcdoc = useMemo(
    () => (current && code !== null && runtime ? buildSrcdoc(current.kind, code, runtime) : null),
    [current?.kind, code, runtime]
  );

  // Messages from the frame - only from OUR frame.
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.source !== frame.current?.contentWindow) return;
      const d = ev.data;
      if (d?.type === "error" && typeof d.message === "string") setError(d.message);
      if (d?.type === "ready" && d.size) {
        setInfo(`${d.meshes} ${d.meshes === 1 ? "Teil" : "Teile"} · ${Math.round(d.size.x)} × ${Math.round(d.size.y)} × ${Math.round(d.size.z)} mm`);
      }
      if (d?.type === "stl" && d.buffer instanceof ArrayBuffer) {
        const url = URL.createObjectURL(new Blob([d.buffer], { type: "model/stl" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = `${safeName(current?.title ?? "Modell")}.stl`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      }
    };
    addEventListener("message", onMessage);
    return () => removeEventListener("message", onMessage);
  }, [current?.title]);

  if (!current) return null;
  const post = (msg: unknown) => frame.current?.contentWindow?.postMessage(msg, "*");

  return (
    <section className="doc preview">
      <div className="doc-head">
        <strong title={current.title}>🧊 {current.title}</strong>
        {previews.length > 1 && (
          <select value={current.id} onChange={(e) => onSelect(Number(e.target.value))} title="Frühere Versionen">
            {previews.map((p, i) => (
              <option key={p.id} value={p.id}>
                {i === 0 ? "Aktuell" : `Version ${previews.length - i}`}: {p.title}
              </option>
            ))}
          </select>
        )}
        {current.kind === "3d" && (
          <>
            <button onClick={() => post({ type: "reset-view" })} title="Ansicht zurücksetzen">
              ⟲
            </button>
            <button onClick={() => post({ type: "export-stl" })} title="Als STL herunterladen (CAD, 3D-Druck)">
              ⬇ STL
            </button>
          </>
        )}
        <button
          onClick={() =>
            code &&
            navigator.clipboard.writeText(code).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            })
          }
          title="Code kopieren"
        >
          {copied ? "✓" : "⧉ Code"}
        </button>
        <button className="icon" onClick={onClose} title="Vorschau ausblenden">
          ✕
        </button>
      </div>
      {error && (
        <div className="preview-error">
          <span>⚠ {error}</span>
          <button
            onClick={() => {
              onAskFix(`Die Vorschau „${current.title}“ zeigt einen Fehler: ${error}\nBitte korrigiere den Code.`);
              setError(null);
            }}
          >
            KI soll es beheben
          </button>
        </div>
      )}
      <div className="preview-frame">
        {srcdoc ? (
          <iframe
            ref={frame}
            key={`${current.id}`}
            title={current.title}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            srcDoc={srcdoc}
          />
        ) : (
          <p className="hint center">Lade Vorschau …</p>
        )}
      </div>
      {info && current.kind === "3d" && <div className="preview-info">{info} · Ziehen = drehen, Rad = zoomen, Rechtsklick = verschieben</div>}
    </section>
  );
}
