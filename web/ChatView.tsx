import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { api, fileObjectUrl, uploadFile, type ChatMessage, type FileMeta, type Preview, type Room, type User, type Version } from "./api";
import { colorOf, DocPanel } from "./DocPanel";
import { CopyButton, Markdown } from "./Markdown";
import { PreviewPanel } from "./PreviewPanel";
import { useChatTitle, useIsMobile, useSettings } from "./settings";
import { useRoomChat } from "./useRoomChat";

const time = (ms: number, locale: string) => new Date(ms).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
type Panel = "doc" | "preview" | null;
const panelKey = (id: string) => `zw-room-panel:${id}`;

/** One chat: normal AI chat; document window and sharing are extras. */
export function ChatView({ roomId, me, models, onMenu, onListChanged, onLeft }: {
  roomId: string;
  me: User;
  models: { models: string[]; default: string };
  /** phone: open the chat list */
  onMenu(): void;
  onListChanged(): void;
  onLeft(): void;
}) {
  const { t } = useSettings();
  const chatTitle = useChatTitle();
  const mobile = useIsMobile();
  const [room, setRoom] = useState<Room | null>(null);
  const [members, setMembers] = useState<User[]>([]);
  const [versions, setVersions] = useState<Version[]>([]);
  // Right side: document OR preview (or nothing); remembered per chat.
  // (phone: panels are full screen, so a chat always opens on the conversation)
  const [panel, setPanelState] = useState<Panel>(() =>
    matchMedia("(max-width: 760px)").matches ? null : (localStorage.getItem(panelKey(roomId)) as Panel) || null
  );
  // Desktop: document/preview over the whole width (chat hidden).
  const [full, setFull] = useState(false);
  // Phone: the AI changed the document / built a preview -> offer it instead of jumping away from the answer.
  const [hint, setHint] = useState<"doc" | "preview" | null>(null);
  const [previews, setPreviews] = useState<Preview[]>([]);
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [sharing, setSharing] = useState(false);

  const setPanel = useCallback(
    (p: Panel) => {
      setPanelState(p);
      setHint(null);
      if (!p) setFull(false);
      if (!matchMedia("(max-width: 760px)").matches) localStorage.setItem(panelKey(roomId), p ?? "");
    },
    [roomId]
  );
  // Phone: an open document/preview is a screen of its own -> the back button/gesture closes it.
  useEffect(() => {
    if (!mobile || !panel) return;
    history.pushState({ zwPanel: true }, "");
    const onPop = () => setPanelState(null);
    addEventListener("popstate", onPop);
    return () => {
      removeEventListener("popstate", onPop);
      if (history.state?.zwPanel) history.back();
    };
  }, [mobile, panel]);

  const loadPreviews = useCallback(
    () => api<Preview[]>("GET", `/rooms/${roomId}/previews`).then(setPreviews, () => undefined),
    [roomId]
  );
  const loadVersions = useCallback(
    () => api<Version[]>("GET", `/rooms/${roomId}/versions`).then(setVersions, () => undefined),
    [roomId]
  );

  useEffect(() => {
    api<{ room: Room; members: User[] }>("GET", `/rooms/${roomId}`)
      .then((r) => {
        setRoom(r.room);
        setMembers(r.members);
      })
      .catch(onLeft);
    loadVersions();
    loadPreviews();
  }, [roomId, loadVersions, loadPreviews]);

  // Only the chat area scrolls. Follow new messages / the streaming answer
  // only while the user is at the bottom (reading further up is not disturbed).
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const onScroll = () => {
    const el = scroller.current;
    if (el) atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const chat = useRoomChat(roomId, {
    onVersion: () => {
      loadVersions();
      // the AI wrote into the document: show it (phone: offer it, don't jump away)
      if (matchMedia("(max-width: 760px)").matches) setHint("doc");
      else setPanel("doc");
    },
    onPreview: (p) => {
      // The AI built a 3D model / view: open the preview on it.
      loadPreviews();
      setPreviewId(p.id);
      if (matchMedia("(max-width: 760px)").matches) setHint("preview");
      else setPanel("preview");
    },
    onMembers: setMembers,
    onRoom: (r) => {
      setRoom(r);
      onListChanged();
    },
    onRemoved: onLeft,
  });

  const scrollKey = `${chat.messages.length}|${chat.streaming?.text.length ?? 0}|${chat.aiBusy}`;
  useEffect(() => {
    const el = scroller.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [scrollKey, room]);

  if (!room) return <div className="center">{t("loading")}</div>;
  const shared = members.length > 1;
  const isOwner = room.created_by === me.id;
  const onlineIds = new Set(chat.online.map((u) => u.id));
  const model = room.model && models.models.includes(room.model) ? room.model : models.default;
  const lastAi = [...chat.messages].reverse().find((m) => m.kind === "ai");
  const lastIsAi = chat.messages.at(-1)?.kind === "ai";

  const rename = async () => {
    const name = prompt(t("newName"), chatTitle(room.name));
    if (name?.trim()) await api("PATCH", `/rooms/${roomId}`, { name });
  };
  const remove = async (u: User) => {
    const self = u.id === me.id;
    if (!confirm(self ? t("confirmLeave") : t("confirmRemove", { name: u.name }))) return;
    await api("DELETE", `/rooms/${roomId}/members/${u.id}`);
    if (self) onLeft();
  };

  return (
    <div
      className={`chatview ${panel === "doc" || (panel === "preview" && previews.length) ? "with-doc" : ""} ${full && !mobile ? "panel-full" : ""}`}
    >
      <section className="conversation">
        <header>
          <button className="icon menu-button only-mobile" onClick={onMenu} aria-label={t("menu")}>
            ☰
          </button>
          <h1 onDoubleClick={rename} title={t("doubleClickRename")}>
            {chatTitle(room.name)}
          </h1>
          <div className="people">
            {shared &&
              members.map((u) => (
                <span
                  key={u.id}
                  className={`avatar ${onlineIds.has(u.id) ? "online" : ""}`}
                  style={{ background: colorOf(u.id) }}
                  title={`${u.name}${onlineIds.has(u.id) ? ` (${t("online")})` : ""}${u.id === room.created_by ? ` – ${t("createdChat")}` : ""}`}
                  onClick={() => (isOwner || u.id === me.id) && u.id !== room.created_by && remove(u)}
                >
                  {u.name.slice(0, 2).toUpperCase()}
                </span>
              ))}
            <button onClick={() => setSharing(!sharing)}>{shared ? t("invite") : t("share")}</button>
          </div>
          {sharing && <Share roomId={roomId} members={members} onDone={() => setSharing(false)} />}
        </header>

        <div className="messages" ref={scroller} onScroll={onScroll}>
          <div className="column">
            {chat.messages.length === 0 && !chat.streaming && (
              <div className="welcome">
                <h2>{t("welcomeTitle")}</h2>
                <p className="hint">{t("welcomeText")}</p>
              </div>
            )}
            {chat.messages.map((m) => (
              <MessageView
                key={m.id}
                m={m}
                roomId={roomId}
                me={me}
                shared={shared}
                canRegenerate={m.id === lastAi?.id && lastIsAi && !chat.aiBusy}
                onOpenPreview={(id) => {
                  setPreviewId(id);
                  setPanel("preview");
                }}
                onRegenerate={chat.regenerate}
              />
            ))}
            {chat.streaming && (
              <div className="msg ai">
                <Markdown text={chat.streaming.text} />
              </div>
            )}
            {chat.aiBusy && !chat.streaming && <p className="hint thinking">{t("thinking")}</p>}
            {chat.notice && <p className="offline">{chat.notice}</p>}
            {hint && (
              <button className="panel-hint" onClick={() => setPanel(hint)}>
                {t(hint === "doc" ? "docUpdated" : "previewReady")}
              </button>
            )}
          </div>
        </div>

        <Composer
          roomId={roomId}
          connected={chat.connected}
          busy={chat.aiBusy}
          shared={shared}
          model={model}
          models={models.models}
          panel={panel}
          hasPreview={previews.length > 0}
          onPanel={(p) => setPanel(panel === p ? null : p)}
          onModel={(m) => api("PATCH", `/rooms/${roomId}`, { model: m })}
          onSend={(text, toAI, fileIds) => {
            atBottom.current = true; // own message: jump to it
            chat.send(text, toAI, fileIds);
            setTimeout(onListChanged, 300); // chat moves to the top of the list
          }}
          onStop={chat.stop}
        />
      </section>

      {panel === "preview" && previews.length > 0 && (
        <PreviewPanel
          roomId={roomId}
          previews={previews}
          selectedId={previewId}
          onSelect={setPreviewId}
          full={full}
          onToggleFull={() => setFull(!full)}
          onClose={() => setPanel(null)}
          onAskFix={(text) => chat.send(text, true)}
        />
      )}
      {panel === "doc" && (
        <DocPanel
          roomId={roomId}
          title={room.name}
          me={me}
          versions={versions}
          onVersionsChange={loadVersions}
          full={full}
          onToggleFull={() => setFull(!full)}
          onClose={() => setPanel(null)}
        />
      )}
    </div>
  );
}


function MessageView({ m, roomId, me, shared, canRegenerate, onRegenerate, onOpenPreview }: {
  m: ChatMessage;
  roomId: string;
  me: User;
  shared: boolean;
  canRegenerate: boolean;
  onRegenerate(): void;
  onOpenPreview(id: number): void;
}) {
  const { t, locale } = useSettings();
  if (m.kind === "ai") {
    return (
      <div className="msg ai">
        <Markdown text={m.text} />
        {m.preview && (
          <button className="preview-chip" onClick={() => onOpenPreview(m.preview!.id)}>
            🧊 {m.preview.title} <span className="hint">– {m.preview.kind === "3d" ? t("open3d") : t("openView")}</span>
          </button>
        )}
        <div className="msg-actions">
          <CopyButton text={m.text} />
          {canRegenerate && (
            <button className="icon" onClick={onRegenerate} title={t("regenerateTitle")}>
              {t("regenerate")}
            </button>
          )}
          {m.model && <span className="model">{m.model}</span>}
          <span className="hint">{time(m.createdAt, locale)}</span>
        </div>
      </div>
    );
  }
  const mine = m.author?.id === me.id;
  return (
    <div className={`msg user ${mine ? "mine" : ""} ${m.kind === "team" ? "team" : ""}`}>
      {(shared || m.kind === "team") && (
        <div className="meta">
          {shared && <strong>{m.author?.name}</strong>}
          {m.kind === "team" && <span className="badge">{t("teamOnly")}</span>}
          <span>{time(m.createdAt, locale)}</span>
        </div>
      )}
      {m.files?.length > 0 && (
        <div className="files">
          {m.files.map((f) => (
            <FileChip key={f.id} roomId={roomId} file={f} />
          ))}
        </div>
      )}
      {m.text && <div className="bubble">{m.text}</div>}
    </div>
  );
}

function FileChip({ roomId, file }: { roomId: string; file: FileMeta }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (file.kind !== "image") return;
    let url: string | null = null;
    fileObjectUrl(roomId, file.id)
      .then((u) => setSrc((url = u)))
      .catch(() => undefined);
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [roomId, file.id, file.kind]);
  if (file.kind === "image" && src) return <img className="thumb" src={src} alt={file.name} title={file.name} />;
  return <span className="file">📄 {file.name}</span>;
}

type Pending = { key: string; name: string; status: "uploading" | "done" | "error"; meta?: FileMeta; error?: string };

function Composer(p: {
  roomId: string;
  connected: boolean;
  busy: boolean;
  shared: boolean;
  model: string;
  models: string[];
  panel: Panel;
  hasPreview: boolean;
  onPanel(p: "doc" | "preview"): void;
  onModel(m: string): void;
  onSend(text: string, toAI: boolean, fileIds: string[]): void;
  onStop(): void;
}) {
  const { t } = useSettings();
  const [text, setText] = useState("");
  const [toAI, setToAI] = useState(true);
  const [files, setFiles] = useState<Pending[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => setToAI(true), [p.shared]);

  const addFiles = (list: FileList | File[]) => {
    for (const file of Array.from(list).slice(0, 10)) {
      const key = crypto.randomUUID();
      setFiles((f) => [...f, { key, name: file.name, status: "uploading" }]);
      uploadFile(p.roomId, file)
        .then((meta) => setFiles((f) => f.map((x) => (x.key === key ? { ...x, status: "done", meta } : x))))
        .catch((e) => setFiles((f) => f.map((x) => (x.key === key ? { ...x, status: "error", error: e.message } : x))));
    }
  };

  const uploading = files.some((f) => f.status === "uploading");
  const ready = files.filter((f) => f.status === "done").map((f) => f.meta!.id);
  const canSend = p.connected && !uploading && (text.trim().length > 0 || ready.length > 0);

  const submit = () => {
    if (!canSend) return;
    p.onSend(text, toAI || !p.shared, ready);
    setText("");
    setFiles([]);
    area.current?.focus();
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div
      className="composer-wrap"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
      }}
    >
      <div className="composer">
        {files.length > 0 && (
          <div className="pending">
            {files.map((f) => (
              <span key={f.key} className={`file ${f.status}`} title={f.error}>
                {f.status === "uploading" ? "⏳" : f.status === "error" ? "⚠" : "📄"} {f.name}
                {f.status === "error" && <em> – {f.error}</em>}
                <button className="x" onClick={() => setFiles((all) => all.filter((x) => x.key !== f.key))}>
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
        <textarea
          ref={area}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          onPaste={(e) => {
            if (e.clipboardData.files.length) {
              e.preventDefault();
              addFiles(e.clipboardData.files);
            }
          }}
          placeholder={p.shared && !toAI ? t("placeholderTeam") : t("placeholderAI")}
          rows={2}
        />
        <div className="composer-bar">
          <select value={p.model} onChange={(e) => p.onModel(e.target.value)} title={t("modelTitle")}>
            {p.models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          <button className="icon" onClick={() => input.current?.click()} title={t("attachTitle")}>
            📎
          </button>
          <input ref={input} type="file" multiple hidden onChange={(e) => e.target.files && addFiles(e.target.files)} />
          <button className={`icon ${p.panel === "doc" ? "on" : ""}`} onClick={() => p.onPanel("doc")} title={t("documentTitle")}>
            {t("document")}
          </button>
          {p.hasPreview && (
            <button className={`icon ${p.panel === "preview" ? "on" : ""}`} onClick={() => p.onPanel("preview")} title={t("previewTitle")}>
              {t("preview")}
            </button>
          )}
          {p.shared && (
            <button className={`icon ${!toAI ? "on" : ""}`} onClick={() => setToAI(!toAI)} title={t("teamOnlyTitle")}>
              {t("teamOnlyButton")}
            </button>
          )}
          <span className="spacer" />
          {p.busy ? (
            <button className="send stop" onClick={p.onStop} title={t("stopTitle")}>
              {t("stop")}
            </button>
          ) : (
            <button className="send" onClick={submit} disabled={!canSend} title={t("sendTitle")}>
              ➤
            </button>
          )}
        </div>
      </div>
      {!p.connected && <p className="offline">{t("connecting")}</p>}
    </div>
  );
}

function Share({ roomId, members, onDone }: { roomId: string; members: User[]; onDone(): void }) {
  const { t } = useSettings();
  const [users, setUsers] = useState<User[]>([]);
  const [q, setQ] = useState("");
  useEffect(() => {
    api<User[]>("GET", "/users").then(setUsers);
  }, []);
  const memberIds = new Set(members.map((m) => m.id));
  const candidates = users.filter(
    (u) => !memberIds.has(u.id) && `${u.name} ${u.email}`.toLowerCase().includes(q.toLowerCase())
  );
  const add = async (u: User) => {
    await api("POST", `/rooms/${roomId}/members`, { userId: u.id });
    onDone();
  };
  return (
    <div className="popover invite">
      <p className="hint">{t("shareHint")}</p>
      <input autoFocus placeholder={t("searchPeople")} value={q} onChange={(e) => setQ(e.target.value)} />
      {candidates.map((u) => (
        <button key={u.id} className="row" onClick={() => add(u)}>
          {u.name} <span className="hint">{u.email}</span>
        </button>
      ))}
      {candidates.length === 0 && (
        <p className="hint">{t("nobodyFound")}</p>
      )}
    </div>
  );
}
