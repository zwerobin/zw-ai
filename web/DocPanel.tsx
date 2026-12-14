import Collaboration from "@tiptap/extension-collaboration";
import CollaborationCaret from "@tiptap/extension-collaboration-caret";
import { TableKit } from "@tiptap/extension-table";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useEffect, useMemo, useState } from "react";
import { WebsocketProvider } from "y-websocket";
import * as Y from "yjs";
import { api, downloadDocx, ticket, wsUrl, type User, type Version } from "./api";
import { useSettings } from "./settings";

/** Stable color per person for their cursor. */
export const colorOf = (s: string) => {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 70% 45%)`;
};

/** Shared document of a room: live co-editing; the AI writes into it on the server. */
export function DocPanel({ roomId, title, me, versions, onVersionsChange, full, onToggleFull, onClose }: {
  roomId: string;
  /** chat title, used as file name */
  title: string;
  me: User;
  versions: Version[];
  onVersionsChange(): void;
  full: boolean;
  onToggleFull(): void;
  onClose(): void;
}) {
  const { t } = useSettings();
  // One Yjs document + connection per room. The ticket is short-lived, so a
  // fresh one is fetched whenever the connection drops.
  const { doc, provider } = useMemo(() => {
    const doc = new Y.Doc();
    const provider = new WebsocketProvider(wsUrl("/ws/doc"), roomId, doc, { connect: false, disableBc: true });
    return { doc, provider };
  }, [roomId]);

  const [synced, setSynced] = useState(false);
  useEffect(() => {
    let alive = true;
    const refreshTicket = async () => {
      try {
        provider.params = { ticket: await ticket(roomId) };
      } catch {
        /* next status change tries again */
      }
    };
    const onStatus = ({ status }: { status: string }) => {
      if (status === "disconnected") refreshTicket();
    };
    const onSync = (s: boolean) => alive && setSynced(s);
    provider.on("status", onStatus);
    provider.on("sync", onSync);
    refreshTicket().then(() => alive && provider.connect());
    return () => {
      alive = false;
      provider.off("status", onStatus);
      provider.off("sync", onSync);
      provider.destroy();
      doc.destroy();
    };
  }, [doc, provider, roomId]);

  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({ undoRedo: false }), // undo/redo comes from Yjs
        TableKit.configure({ table: { resizable: false } }),
        Collaboration.configure({ document: doc, field: "default" }),
        CollaborationCaret.configure({ provider, user: { name: me.name, color: colorOf(me.id) } }),
      ],
      editorProps: { attributes: { class: "doc-content" } },
    },
    [doc, provider]
  );

  return (
    <section className="doc">
      <div className="doc-head">
        <strong>{t("documentTitleBar")}</strong>
        {editor && <Download roomId={roomId} title={title} editor={editor} />}
        <Versions roomId={roomId} versions={versions} onChange={onVersionsChange} />
        <PanelButtons full={full} onToggleFull={onToggleFull} onClose={onClose} closeTitle={t("hideDocument")} />
      </div>
      <div className="doc-bar">{editor && <Toolbar editor={editor} />}</div>
      {!synced && <p className="hint">{t("documentLoading")}</p>}
      <EditorContent editor={editor} className="doc-scroll" />
    </section>
  );
}

/** Desktop: show large / close. Phone: the panel is full screen, "← Chat" goes back. */
export function PanelButtons({ full, onToggleFull, onClose, closeTitle }: {
  full: boolean;
  onToggleFull(): void;
  onClose(): void;
  closeTitle: string;
}) {
  const { t } = useSettings();
  return (
    <>
      <button className="icon only-desktop" onClick={onToggleFull} title={t(full ? "exitFullView" : "fullView")}>
        {full ? "⤡" : "⤢"}
      </button>
      <button className="icon only-desktop" onClick={onClose} title={closeTitle}>
        ✕
      </button>
      <button className="back only-mobile" onClick={onClose}>
        {t("backToChat")}
      </button>
    </>
  );
}

/** Word download (built on the server) and PDF via the browser's print dialog. */
function Download({ roomId, title, editor }: { roomId: string; title: string; editor: Editor }) {
  const { t } = useSettings();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const word = async () => {
    setOpen(false);
    setBusy(true);
    try {
      await downloadDocx(roomId, title);
    } catch (e: any) {
      alert(t("downloadFailed", { msg: e.message }));
    } finally {
      setBusy(false);
    }
  };

  const pdf = () => {
    setOpen(false);
    // Print only the document (no app around it); the title becomes the PDF's file name.
    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;width:0;height:0;border:0;right:0;bottom:0";
    document.body.appendChild(frame);
    const d = frame.contentDocument!;
    d.open();
    d.write(`<!doctype html><html lang="de"><head><meta charset="utf-8"><title></title><style>
      @page { size: A4; margin: 20mm 18mm; }
      body { font: 11pt/1.5 Calibri, "Segoe UI", Arial, sans-serif; color: #111; }
      h1 { font-size: 20pt; margin: 0 0 10pt; } h2 { font-size: 15pt; margin: 14pt 0 6pt; } h3 { font-size: 12.5pt; margin: 12pt 0 4pt; }
      p { margin: 0 0 6pt; } ul, ol { margin: 0 0 6pt; padding-left: 18pt; }
      table { border-collapse: collapse; width: 100%; margin: 8pt 0; page-break-inside: auto; }
      tr { page-break-inside: avoid; } th, td { border: 1px solid #999; padding: 4pt 6pt; vertical-align: top; text-align: left; }
      th { background: #eee; } blockquote { margin: 0 0 6pt; padding-left: 10pt; border-left: 3px solid #bbb; color: #444; }
      pre { background: #f3f3f3; padding: 8pt; white-space: pre-wrap; } code { font-family: Consolas, monospace; }
      h1, h2, h3 { page-break-after: avoid; }
    </style></head><body></body></html>`);
    d.close();
    d.title = title;
    // Content comes from the editor (schema-filtered HTML), inserted as DOM, not as page markup.
    d.body.innerHTML = editor.getHTML();
    const previousTitle = document.title;
    document.title = title; // some browsers take the file name from the parent page
    setTimeout(() => {
      frame.contentWindow!.focus();
      frame.contentWindow!.print();
      setTimeout(() => {
        document.title = previousTitle;
        frame.remove();
      }, 1000);
    }, 100);
  };

  return (
    <div className="versions">
      <button onClick={() => setOpen(!open)} disabled={busy}>
        {busy ? t("downloading") : t("download")}
      </button>
      {open && (
        <div className="popover menu">
          <button className="row" onClick={word}>
            {t("word")} <span className="hint">{t("wordHint")}</span>
          </button>
          <button className="row" onClick={pdf}>
            {t("pdf")} <span className="hint">{t("pdfHint")}</span>
          </button>
        </div>
      )}
    </div>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  const { t } = useSettings();
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      h1: e.isActive("heading", { level: 1 }),
      h2: e.isActive("heading", { level: 2 }),
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      inTable: e.isActive("table"),
    }),
  });
  const b = (label: string, active: boolean, run: () => void, title?: string) => (
    <button className={active ? "on" : ""} onMouseDown={(e) => e.preventDefault()} onClick={run} title={title ?? label}>
      {label}
    </button>
  );
  const c = () => editor.chain().focus();
  return (
    <div className="toolbar">
      {b("H1", s.h1, () => c().toggleHeading({ level: 1 }).run(), t("heading1"))}
      {b("H2", s.h2, () => c().toggleHeading({ level: 2 }).run(), t("heading2"))}
      {b(t("bold"), s.bold, () => c().toggleBold().run(), t("boldTitle"))}
      {b(t("italic"), s.italic, () => c().toggleItalic().run(), t("italicTitle"))}
      {b(t("bulletList"), s.bullet, () => c().toggleBulletList().run())}
      {b(t("orderedList"), s.ordered, () => c().toggleOrderedList().run())}
      {b(t("table"), false, () => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(), t("insertTable"))}
      {s.inTable && (
        <>
          {b(t("addRow"), false, () => c().addRowAfter().run())}
          {b(t("addColumn"), false, () => c().addColumnAfter().run())}
          {b(t("deleteRow"), false, () => c().deleteRow().run())}
          {b(t("deleteColumn"), false, () => c().deleteColumn().run())}
        </>
      )}
      {b("↶", false, () => c().undo().run(), t("undo"))}
      {b("↷", false, () => c().redo().run(), t("redo"))}
    </div>
  );
}

function Versions({ roomId, versions, onChange }: { roomId: string; versions: Version[]; onChange(): void }) {
  const { t, locale } = useSettings();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<{ v: Version; html: string } | null>(null);
  const when = (ms: number) =>
    new Date(ms).toLocaleString(locale, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

  const save = async () => {
    const summary = prompt(t("versionPrompt"), t("versionDefault"));
    if (summary === null) return;
    await api("POST", `/rooms/${roomId}/versions`, { summary });
    onChange();
  };
  const show = async (v: Version) => {
    const full = await api<Version & { html: string }>("GET", `/rooms/${roomId}/versions/${v.id}`);
    setPreview({ v, html: full.html });
  };
  const restore = async (v: Version) => {
    if (!confirm(t("confirmRestore", { id: v.id, summary: v.summary }))) return;
    await api("POST", `/rooms/${roomId}/versions/${v.id}/restore`);
    setPreview(null);
    setOpen(false);
    onChange();
  };

  return (
    <div className="versions">
      <button onClick={save}>{t("saveVersion")}</button>
      <button onClick={() => setOpen(!open)}>{t("versions", { n: versions.length })}</button>
      {open && (
        <div className="popover">
          {versions.length === 0 && <p className="hint">{t("noVersions")}</p>}
          {versions.map((v) => (
            <div key={v.id} className="version">
              <div>
                <strong>#{v.id}</strong> {v.summary}
                <div className="hint">
                  {v.author} · {when(v.createdAt)}
                </div>
              </div>
              <div className="actions">
                <button onClick={() => show(v)}>{t("view")}</button>
                <button onClick={() => restore(v)}>{t("restore")}</button>
              </div>
            </div>
          ))}
        </div>
      )}
      {preview && (
        <div className="modal" onClick={() => setPreview(null)}>
          <div className="modal-body" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <strong>{t("versionTitle", { id: preview.v.id, summary: preview.v.summary })}</strong>
              <div>
                <button onClick={() => restore(preview.v)}>{t("restore")}</button>
                <button onClick={() => setPreview(null)}>{t("close")}</button>
              </div>
            </div>
            {/* Rendered from our own server-side editor output (TipTap schema), not raw user HTML. */}
            <div className="doc-content" dangerouslySetInnerHTML={{ __html: preview.html }} />
          </div>
        </div>
      )}
    </div>
  );
}
