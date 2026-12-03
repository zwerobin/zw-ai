import Collaboration from "@tiptap/extension-collaboration";
import CollaborationCaret from "@tiptap/extension-collaboration-caret";
import { TableKit } from "@tiptap/extension-table";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useEffect, useMemo, useState } from "react";
import { WebsocketProvider } from "y-websocket";
import * as Y from "yjs";
import { api, ticket, wsUrl, type User, type Version } from "./api";

/** Stable color per person for their cursor. */
export const colorOf = (s: string) => {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 70% 45%)`;
};

/** Shared document of a room: live co-editing; the AI writes into it on the server. */
export function DocPanel({ roomId, me, versions, onVersionsChange, onClose }: {
  roomId: string;
  me: User;
  versions: Version[];
  onVersionsChange(): void;
  onClose(): void;
}) {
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
        <strong>📄 Dokument</strong>
        <Versions roomId={roomId} versions={versions} onChange={onVersionsChange} />
        <button className="icon" onClick={onClose} title="Dokument ausblenden">
          ✕
        </button>
      </div>
      <div className="doc-bar">{editor && <Toolbar editor={editor} />}</div>
      {!synced && <p className="hint">Dokument wird geladen …</p>}
      <EditorContent editor={editor} className="doc-scroll" />
    </section>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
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
      {b("H1", s.h1, () => c().toggleHeading({ level: 1 }).run(), "Überschrift")}
      {b("H2", s.h2, () => c().toggleHeading({ level: 2 }).run(), "Zwischenüberschrift")}
      {b("F", s.bold, () => c().toggleBold().run(), "Fett")}
      {b("K", s.italic, () => c().toggleItalic().run(), "Kursiv")}
      {b("• Liste", s.bullet, () => c().toggleBulletList().run())}
      {b("1. Liste", s.ordered, () => c().toggleOrderedList().run())}
      {b("Tabelle", false, () => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(), "Tabelle einfügen")}
      {s.inTable && (
        <>
          {b("+ Zeile", false, () => c().addRowAfter().run())}
          {b("+ Spalte", false, () => c().addColumnAfter().run())}
          {b("− Zeile", false, () => c().deleteRow().run())}
          {b("− Spalte", false, () => c().deleteColumn().run())}
        </>
      )}
      {b("↶", false, () => c().undo().run(), "Rückgängig")}
      {b("↷", false, () => c().redo().run(), "Wiederholen")}
    </div>
  );
}

function Versions({ roomId, versions, onChange }: { roomId: string; versions: Version[]; onChange(): void }) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<{ v: Version; html: string } | null>(null);
  const when = (ms: number) =>
    new Date(ms).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

  const save = async () => {
    const summary = prompt("Kurze Beschreibung der Version:", "Version gespeichert");
    if (summary === null) return;
    await api("POST", `/rooms/${roomId}/versions`, { summary });
    onChange();
  };
  const show = async (v: Version) => {
    const full = await api<Version & { html: string }>("GET", `/rooms/${roomId}/versions/${v.id}`);
    setPreview({ v, html: full.html });
  };
  const restore = async (v: Version) => {
    if (!confirm(`Version ${v.id} („${v.summary}") wiederherstellen? Der aktuelle Stand wird ersetzt – er bleibt als Version erhalten, falls gespeichert.`)) return;
    await api("POST", `/rooms/${roomId}/versions/${v.id}/restore`);
    setPreview(null);
    setOpen(false);
    onChange();
  };

  return (
    <div className="versions">
      <button onClick={save}>Version speichern</button>
      <button onClick={() => setOpen(!open)}>Versionen ({versions.length})</button>
      {open && (
        <div className="popover">
          {versions.length === 0 && <p className="hint">Noch keine Versionen.</p>}
          {versions.map((v) => (
            <div key={v.id} className="version">
              <div>
                <strong>#{v.id}</strong> {v.summary}
                <div className="hint">
                  {v.author} · {when(v.createdAt)}
                </div>
              </div>
              <div className="actions">
                <button onClick={() => show(v)}>Ansehen</button>
                <button onClick={() => restore(v)}>Wiederherstellen</button>
              </div>
            </div>
          ))}
        </div>
      )}
      {preview && (
        <div className="modal" onClick={() => setPreview(null)}>
          <div className="modal-body" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <strong>
                Version #{preview.v.id}: {preview.v.summary}
              </strong>
              <div>
                <button onClick={() => restore(preview.v)}>Wiederherstellen</button>
                <button onClick={() => setPreview(null)}>Schließen</button>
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
