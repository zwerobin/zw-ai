import { useEffect, useRef, useState } from "react";
import { api, type Preview } from "./api";

/**
 * Shows a 3D model / HTML view the AI built - in a fully isolated frame:
 *  - its own page /preview-frame with its own Content-Security-Policy (from the
 *    server): no network at all, so the code cannot send data anywhere
 *  - sandbox="allow-scripts" WITHOUT allow-same-origin: own opaque origin, no
 *    access to this app, its login, cookies or storage
 *  - the code is handed over via postMessage; messages are only accepted from
 *    our own frame (ready / error / STL data)
 */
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
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    if (!current) return;
    setCode(null);
    setError(null);
    setInfo(null);
    api<Preview & { code: string }>("GET", `/rooms/${roomId}/previews/${current.id}`)
      .then((p) => setCode(p.code))
      .catch((e) => setError(e.message));
  }, [roomId, current?.id]);


  // Messages from the frame - only from OUR frame.
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.source !== frame.current?.contentWindow) return;
      const d = ev.data;
      // The empty frame is ready: hand over the code (once per frame).
      if (d?.type === "frame-ready" && current && code !== null) {
        frame.current?.contentWindow?.postMessage({ type: "load", kind: current.kind, code }, "*");
      }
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
  }, [current?.id, current?.kind, current?.title, code]);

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
        {code !== null ? (
          <iframe
            ref={frame}
            key={`${current.id}`}
            title={current.title}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            src="/preview-frame"
          />
        ) : (
          <p className="hint center">Lade Vorschau …</p>
        )}
      </div>
      {info && current.kind === "3d" && <div className="preview-info">{info} · Ziehen = drehen, Rad = zoomen, Rechtsklick = verschieben</div>}
    </section>
  );
}
