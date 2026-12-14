import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Room, type User } from "./api";
import { signOut } from "./auth";
import { ChatView } from "./ChatView";
import { useChatTitle, useSettings, type Lang, type Theme } from "./settings";

const chatFromHash = () => /^#\/c\/([\w-]+)/.exec(location.hash)?.[1] ?? null;

type GroupKey = "today" | "yesterday" | "last7" | "older";
function group(ms: number): GroupKey {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const day = 86_400_000;
  if (ms >= start.getTime()) return "today";
  if (ms >= start.getTime() - day) return "yesterday";
  if (ms >= start.getTime() - 7 * day) return "last7";
  return "older";
}


export function App() {
  const { t } = useSettings();
  const chatTitle = useChatTitle();
  const [me, setMe] = useState<User | null>(null);
  const [chats, setChats] = useState<Room[]>([]);
  const [models, setModels] = useState<{ models: string[]; default: string } | null>(null);
  const [current, setCurrent] = useState<string | null>(chatFromHash());
  const [error, setError] = useState<string | null>(null);
  // Phone: the chat list is a drawer that slides in from the left.
  const [menuOpen, setMenuOpen] = useState(false);

  const loadChats = useCallback(
    () => api<Room[]>("GET", "/rooms").then(setChats, (e) => console.warn("Loading chats failed:", e)),
    []
  );

  useEffect(() => {
    Promise.all([api<User>("GET", "/me"), api<{ models: string[]; default: string }>("GET", "/models"), loadChats()])
      .then(([u, m]) => {
        setMe(u);
        setModels(m);
      })
      .catch((e) => setError(e.message));
    const onHash = () => {
      setCurrent(chatFromHash());
      setMenuOpen(false); // chat picked -> close the drawer
    };
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, [loadChats]);

  const newChat = async () => {
    const chat = await api<Room>("POST", "/rooms", {});
    await loadChats();
    location.hash = `#/c/${chat.id}`;
  };
  const renameChat = async (c: Room) => {
    const name = prompt(t("newName"), chatTitle(c.name));
    if (name?.trim()) {
      await api("PATCH", `/rooms/${c.id}`, { name });
      loadChats();
    }
  };
  const deleteChat = async (c: Room) => {
    const mine = c.created_by === me?.id;
    if (!confirm(t(mine ? "confirmDeleteChat" : "confirmLeaveChat", { name: chatTitle(c.name) }))) return;
    if (mine) await api("DELETE", `/rooms/${c.id}`);
    else await api("DELETE", `/rooms/${c.id}/members/${me!.id}`);
    if (current === c.id) location.hash = "";
    loadChats();
  };

  if (error) return <div className="center">{t("error", { msg: error })}</div>;
  if (!me || !models) return <div className="center">{t("loading")}</div>;

  const groups = new Map<GroupKey, Room[]>();
  for (const c of chats) {
    const g = group(c.last_activity ?? c.created_at);
    groups.set(g, [...(groups.get(g) ?? []), c]);
  }

  return (
    <div className="app">
      {menuOpen && <div className="backdrop only-mobile" onClick={() => setMenuOpen(false)} />}
      <aside className={`sidebar ${menuOpen ? "open" : ""}`}>
        <div className="brand">
          ZW KI
          <button className="icon only-mobile" onClick={() => setMenuOpen(false)} aria-label="✕">
            ✕
          </button>
        </div>
        <button className="new" onClick={newChat}>
          {t("newChatButton")}
        </button>
        <nav>
          {[...groups].map(([label, list]) => (
            <div key={label} className="group">
              <div className="group-label">{t(label)}</div>
              {list.map((c) => (
                <div key={c.id} className={`item ${c.id === current ? "active" : ""}`}>
                  <a href={`#/c/${c.id}`} title={chatTitle(c.name)}>
                    {(c.member_count ?? 1) > 1 && <span title={t("shared")}>👥 </span>}
                    {chatTitle(c.name)}
                  </a>
                  <span className="item-actions">
                    <button onClick={() => renameChat(c)} title={t("rename")}>
                      ✎
                    </button>
                    <button onClick={() => deleteChat(c)} title={c.created_by === me.id ? t("delete") : t("leave")}>
                      🗑
                    </button>
                  </span>
                </div>
              ))}
            </div>
          ))}
          {chats.length === 0 && <p className="hint">{t("noChats")}</p>}
        </nav>
        <ProfileMenu me={me} />
      </aside>
      <main>
        {current ? (
          <ChatView
            key={current}
            roomId={current}
            me={me}
            models={models}
            onMenu={() => setMenuOpen(true)}
            onListChanged={loadChats}
            onLeft={() => {
              location.hash = "";
              loadChats();
            }}
          />
        ) : (
          <div className="center home">
            <button className="icon menu-button only-mobile" onClick={() => setMenuOpen(true)}>
              ☰ {t("menu")}
            </button>
            <div>
              <h2>{t("hello", { name: me.name.split(" ")[0]! })}</h2>
              <p className="hint">{t("startHint")}</p>
              <button className="new big" onClick={newChat}>
                {t("newChatButton")}
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

/** Click on your name: theme (light / dark / system), language, sign out. */
function ProfileMenu({ me }: { me: User }) {
  const { t, theme, setTheme, lang, setLang } = useSettings();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // close on outside click / Escape
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("mousedown", onDown);
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("mousedown", onDown);
      removeEventListener("keydown", onKey);
    };
  }, [open]);

  const themes: [Theme, string][] = [
    ["light", `☀ ${t("themeLight")}`],
    ["dark", `☾ ${t("themeDark")}`],
    ["system", `⚙ ${t("themeSystem")}`],
  ];
  const langs: [Lang, string][] = [
    ["de", "Deutsch"],
    ["en", "English"],
  ];

  return (
    <div className="me" ref={ref}>
      <button className="profile" onClick={() => setOpen(!open)} title={t("profile")} aria-expanded={open}>
        <span className="initials">{me.name.slice(0, 2).toUpperCase()}</span>
        <span className="who">{me.name}</span>
      </button>
      {open && (
        <div className="profile-menu" role="menu">
          <div className="profile-head">
            <strong>{me.name}</strong>
            <span className="hint">{me.email}</span>
          </div>
          <div className="setting">
            <span className="label">{t("theme")}</span>
            <div className="segmented">
              {themes.map(([v, label]) => (
                <button key={v} className={theme === v ? "on" : ""} onClick={() => setTheme(v)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="setting">
            <span className="label">{t("language")}</span>
            <div className="segmented">
              {langs.map(([v, label]) => (
                <button key={v} className={lang === v ? "on" : ""} onClick={() => setLang(v)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <button className="signout" onClick={() => signOut()}>
            {t("signOut")}
          </button>
        </div>
      )}
    </div>
  );
}
