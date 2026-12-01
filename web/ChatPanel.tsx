import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { User } from "./api";
import type { RoomChat } from "./useRoomChat";

const time = (ms: number) => new Date(ms).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });

export function ChatPanel({ chat, me }: { chat: RoomChat; me: User }) {
  const [text, setText] = useState("");
  const [toAI, setToAI] = useState(true);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [chat.messages.length, chat.streaming?.text]);

  const submit = () => {
    if (!text.trim() || !chat.connected) return;
    chat.send(text, toAI);
    setText("");
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <section className="chat">
      <div className="messages">
        {chat.messages.length === 0 && (
          <p className="hint">
            Schreibt der KI, was ihr braucht – z. B. „Erstelle einen Angebotsentwurf für …". Mit „Nur Team" schreibt
            ihr euch gegenseitig, ohne dass die KI antwortet.
          </p>
        )}
        {chat.messages.map((m) => (
          <div key={m.id} className={`msg ${m.kind} ${m.author?.id === me.id ? "mine" : ""}`}>
            <div className="meta">
              <strong>{m.author ? m.author.name : "KI"}</strong>
              {m.kind === "team" && <span className="badge">Nur Team</span>}
              {m.kind === "ai" && m.model && <span className="model">{m.model}</span>}
              <span>{time(m.createdAt)}</span>
            </div>
            <div className="text">{m.text}</div>
          </div>
        ))}
        {chat.streaming && (
          <div className="msg ai">
            <div className="meta">
              <strong>KI</strong>
              <span>schreibt …</span>
            </div>
            <div className="text">{chat.streaming.text}</div>
          </div>
        )}
        {chat.aiBusy && !chat.streaming && <p className="hint">KI denkt nach …</p>}
        <div ref={bottom} />
      </div>

      <div className="composer">
        <div className="target">
          <button className={toAI ? "on" : ""} onClick={() => setToAI(true)} title="Die KI antwortet">
            An die KI
          </button>
          <button className={!toAI ? "on" : ""} onClick={() => setToAI(false)} title="Die KI antwortet nicht">
            Nur Team
          </button>
        </div>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          placeholder={toAI ? "Nachricht an die KI … (Enter senden, Shift+Enter neue Zeile)" : "Nachricht ans Team …"}
          rows={3}
        />
        <button className="send" onClick={submit} disabled={!text.trim() || !chat.connected}>
          Senden
        </button>
      </div>
      {!chat.connected && <p className="offline">Verbindung wird hergestellt …</p>}
    </section>
  );
}
