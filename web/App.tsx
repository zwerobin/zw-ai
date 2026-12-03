import { useCallback, useEffect, useState } from "react";
import { api, type Room, type User } from "./api";
import { signOut } from "./auth";
import { ChatView } from "./ChatView";

const chatFromHash = () => /^#\/c\/([\w-]+)/.exec(location.hash)?.[1] ?? null;

function group(ms: number): string {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const day = 86_400_000;
  if (ms >= start.getTime()) return "Heute";
  if (ms >= start.getTime() - day) return "Gestern";
  if (ms >= start.getTime() - 7 * day) return "Letzte 7 Tage";
  return "Älter";
}

export function App() {
  const [me, setMe] = useState<User | null>(null);
  const [chats, setChats] = useState<Room[]>([]);
  const [models, setModels] = useState<{ models: string[]; default: string } | null>(null);
  const [current, setCurrent] = useState<string | null>(chatFromHash());
  const [error, setError] = useState<string | null>(null);

  const loadChats = useCallback(() => api<Room[]>("GET", "/rooms").then(setChats), []);

  useEffect(() => {
    Promise.all([api<User>("GET", "/me"), api<{ models: string[]; default: string }>("GET", "/models"), loadChats()])
      .then(([u, m]) => {
        setMe(u);
        setModels(m);
      })
      .catch((e) => setError(e.message));
    const onHash = () => setCurrent(chatFromHash());
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, [loadChats]);

  const newChat = async () => {
    const chat = await api<Room>("POST", "/rooms", {});
    await loadChats();
    location.hash = `#/c/${chat.id}`;
  };
  const renameChat = async (c: Room) => {
    const name = prompt("Neuer Name:", c.name);
    if (name?.trim()) {
      await api("PATCH", `/rooms/${c.id}`, { name });
      loadChats();
    }
  };
  const deleteChat = async (c: Room) => {
    const mine = c.created_by === me?.id;
    if (!confirm(mine ? `Chat „${c.name}“ mit Dokument und Versionen löschen?` : `Chat „${c.name}“ verlassen?`)) return;
    if (mine) await api("DELETE", `/rooms/${c.id}`);
    else await api("DELETE", `/rooms/${c.id}/members/${me!.id}`);
    if (current === c.id) location.hash = "";
    loadChats();
  };

  if (error) return <div className="center">Fehler: {error}</div>;
  if (!me || !models) return <div className="center">Lade …</div>;

  const groups = new Map<string, Room[]>();
  for (const c of chats) {
    const g = group(c.last_activity ?? c.created_at);
    groups.set(g, [...(groups.get(g) ?? []), c]);
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">ZW KI</div>
        <button className="new" onClick={newChat}>
          + Neuer Chat
        </button>
        <nav>
          {[...groups].map(([label, list]) => (
            <div key={label} className="group">
              <div className="group-label">{label}</div>
              {list.map((c) => (
                <div key={c.id} className={`item ${c.id === current ? "active" : ""}`}>
                  <a href={`#/c/${c.id}`} title={c.name}>
                    {(c.member_count ?? 1) > 1 && <span title="Geteilt">👥 </span>}
                    {c.name}
                  </a>
                  <span className="item-actions">
                    <button onClick={() => renameChat(c)} title="Umbenennen">
                      ✎
                    </button>
                    <button onClick={() => deleteChat(c)} title={c.created_by === me.id ? "Löschen" : "Verlassen"}>
                      🗑
                    </button>
                  </span>
                </div>
              ))}
            </div>
          ))}
          {chats.length === 0 && <p className="hint">Noch keine Chats.</p>}
        </nav>
        <div className="me">
          <span>{me.name}</span>
          <button onClick={() => signOut()}>Abmelden</button>
        </div>
      </aside>
      <main>
        {current ? (
          <ChatView
            key={current}
            roomId={current}
            me={me}
            models={models}
            onListChanged={loadChats}
            onLeft={() => {
              location.hash = "";
              loadChats();
            }}
          />
        ) : (
          <div className="center">
            <div>
              <h2>Hallo {me.name.split(" ")[0]}!</h2>
              <p className="hint">Starte einen neuen Chat oder wähle links einen vorhandenen.</p>
              <button className="new big" onClick={newChat}>
                + Neuer Chat
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
