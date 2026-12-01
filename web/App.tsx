import { useCallback, useEffect, useState } from "react";
import { api, type Room, type User, type Version } from "./api";
import { signOut } from "./auth";
import { ChatPanel } from "./ChatPanel";
import { colorOf, DocPanel } from "./DocPanel";
import { useRoomChat } from "./useRoomChat";

const roomFromHash = () => /^#\/r\/([\w-]+)/.exec(location.hash)?.[1] ?? null;

export function App() {
  const [me, setMe] = useState<User | null>(null);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [current, setCurrent] = useState<string | null>(roomFromHash());
  const [error, setError] = useState<string | null>(null);

  const loadRooms = useCallback(() => api<Room[]>("GET", "/rooms").then(setRooms), []);

  useEffect(() => {
    api<User>("GET", "/me").then(setMe).catch((e) => setError(e.message));
    loadRooms().catch((e) => setError(e.message));
    const onHash = () => setCurrent(roomFromHash());
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, [loadRooms]);

  const createRoom = async () => {
    const name = prompt("Name des neuen Raums (z. B. „Angebot Kunde X“):");
    if (!name?.trim()) return;
    const room = await api<Room>("POST", "/rooms", { name });
    await loadRooms();
    location.hash = `#/r/${room.id}`;
  };

  if (error) return <div className="center">Fehler: {error}</div>;
  if (!me) return <div className="center">Lade …</div>;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">ZW Raum</div>
        <button className="new" onClick={createRoom}>
          + Neuer Raum
        </button>
        <nav>
          {rooms.map((r) => (
            <a key={r.id} href={`#/r/${r.id}`} className={r.id === current ? "active" : ""}>
              {r.name}
            </a>
          ))}
          {rooms.length === 0 && <p className="hint">Noch keine Räume.</p>}
        </nav>
        <div className="me">
          <span>{me.name}</span>
          <button onClick={() => signOut()}>Abmelden</button>
        </div>
      </aside>
      <main>
        {current ? (
          <RoomView
            key={current}
            roomId={current}
            me={me}
            onLeft={() => {
              location.hash = "";
              loadRooms();
            }}
            onRenamed={loadRooms}
          />
        ) : (
          <div className="center">
            <div>
              <h2>Gemeinsam mit der KI arbeiten</h2>
              <p>Wähle links einen Raum oder lege einen neuen an und lade Kollegen ein.</p>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

function RoomView({ roomId, me, onLeft, onRenamed }: {
  roomId: string;
  me: User;
  onLeft(): void;
  onRenamed(): void;
}) {
  const [room, setRoom] = useState<Room | null>(null);
  const [members, setMembers] = useState<User[]>([]);
  const [versions, setVersions] = useState<Version[]>([]);
  const [inviting, setInviting] = useState(false);
  const [models, setModels] = useState<{ models: string[]; default: string } | null>(null);
  useEffect(() => {
    api<{ models: string[]; default: string }>("GET", "/models").then(setModels);
  }, []);

  const loadVersions = useCallback(
    () => api<Version[]>("GET", `/rooms/${roomId}/versions`).then(setVersions),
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
  }, [roomId, loadVersions]);

  const chat = useRoomChat(roomId, {
    onVersion: () => loadVersions(),
    onMembers: setMembers,
    onRoom: (r) => {
      setRoom(r);
      onRenamed();
    },
    onRemoved: onLeft,
  });

  if (!room) return <div className="center">Lade Raum …</div>;
  const isOwner = room.created_by === me.id;
  const onlineIds = new Set(chat.online.map((u) => u.id));

  const rename = async () => {
    const name = prompt("Neuer Name:", room.name);
    if (name?.trim()) await api("PATCH", `/rooms/${roomId}`, { name });
  };
  const remove = async (u: User) => {
    const self = u.id === me.id;
    if (!confirm(self ? "Raum verlassen?" : `${u.name} aus dem Raum entfernen?`)) return;
    await api("DELETE", `/rooms/${roomId}/members/${u.id}`);
    if (self) onLeft();
  };
  const del = async () => {
    if (!confirm(`Raum „${room.name}" mit Chat, Dokument und Versionen endgültig löschen?`)) return;
    await api("DELETE", `/rooms/${roomId}`);
    onLeft();
  };

  return (
    <div className="room">
      <header>
        <h1 onDoubleClick={rename} title="Doppelklick zum Umbenennen">
          {room.name}
        </h1>
        <div className="people">
          {models && (
            <label className="model-select" title="Welche KI in diesem Raum antwortet (gilt für alle)">
              KI-Modell
              <select
                value={room.model && models.models.includes(room.model) ? room.model : models.default}
                onChange={(e) => api("PATCH", `/rooms/${roomId}`, { model: e.target.value })}
                disabled={models.models.length < 2}
              >
                {models.models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
          )}
          {members.map((u) => (
            <span
              key={u.id}
              className={`avatar ${onlineIds.has(u.id) ? "online" : ""}`}
              style={{ background: colorOf(u.id) }}
              title={`${u.name}${onlineIds.has(u.id) ? " (online)" : ""}${u.id === room.created_by ? " – hat den Raum angelegt" : ""}`}
              onClick={() => (isOwner || u.id === me.id) && u.id !== room.created_by && remove(u)}
            >
              {u.name.slice(0, 2).toUpperCase()}
            </span>
          ))}
          <button onClick={() => setInviting(!inviting)}>+ Einladen</button>
          {isOwner && (
            <button className="danger" onClick={del}>
              Löschen
            </button>
          )}
        </div>
        {inviting && <Invite roomId={roomId} members={members} onDone={() => setInviting(false)} />}
      </header>
      <div className="split">
        <ChatPanel chat={chat} me={me} />
        <DocPanel roomId={roomId} me={me} versions={versions} onVersionsChange={loadVersions} />
      </div>
    </div>
  );
}

function Invite({ roomId, members, onDone }: { roomId: string; members: User[]; onDone(): void }) {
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
      <input autoFocus placeholder="Name oder E-Mail suchen …" value={q} onChange={(e) => setQ(e.target.value)} />
      {candidates.map((u) => (
        <button key={u.id} className="row" onClick={() => add(u)}>
          {u.name} <span className="hint">{u.email}</span>
        </button>
      ))}
      {candidates.length === 0 && (
        <p className="hint">
          Niemand gefunden. Einladen kann man Kollegen, die den Raum schon einmal geöffnet haben – schick ihnen den
          Link, danach erscheinen sie hier.
        </p>
      )}
    </div>
  );
}
