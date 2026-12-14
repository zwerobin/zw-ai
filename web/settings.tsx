// Personal settings (theme, language) - stored in this browser - and the UI texts in German and English.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type Theme = "light" | "dark" | "system";
export type Lang = "de" | "en";

const THEME_KEY = "zw-ki-theme";
const LANG_KEY = "zw-ki-lang";

export const storedTheme = (): Theme => (localStorage.getItem(THEME_KEY) as Theme) || "system";
export const storedLang = (): Lang => {
  const v = localStorage.getItem(LANG_KEY);
  if (v === "de" || v === "en") return v;
  return navigator.language.toLowerCase().startsWith("de") ? "de" : "en";
};

const prefersDark = () => matchMedia("(prefers-color-scheme: dark)").matches;

/** Sets data-theme on <html> (also called before React renders -> no flash). */
export function applyTheme(theme: Theme): void {
  const dark = theme === "dark" || (theme === "system" && prefersDark());
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

// ---- texts ----
const de = {
  loading: "Lade …",
  newChat: "Neuer Chat",
  newChatButton: "+ Neuer Chat",
  today: "Heute",
  yesterday: "Gestern",
  last7: "Letzte 7 Tage",
  older: "Älter",
  shared: "Geteilt",
  rename: "Umbenennen",
  delete: "Löschen",
  leave: "Verlassen",
  noChats: "Noch keine Chats.",
  newName: "Neuer Name:",
  confirmDeleteChat: "Chat „{name}“ mit Dokument und Versionen löschen?",
  confirmLeaveChat: "Chat „{name}“ verlassen?",
  hello: "Hallo {name}!",
  startHint: "Starte einen neuen Chat oder öffne einen vorhandenen aus der Liste.",
  error: "Fehler: {msg}",
  // profile
  profile: "Profil",
  theme: "Design",
  themeLight: "Hell",
  themeDark: "Dunkel",
  themeSystem: "System",
  language: "Sprache",
  signOut: "Abmelden",
  // chat
  doubleClickRename: "Doppelklick zum Umbenennen",
  online: "online",
  createdChat: "hat den Chat angelegt",
  invite: "+ Einladen",
  share: "Teilen",
  confirmLeave: "Chat verlassen?",
  confirmRemove: "{name} aus dem Chat entfernen?",
  welcomeTitle: "Womit kann ich helfen?",
  welcomeText:
    "Frag einfach los. Für längere Texte wie Angebote oder Konzepte nutze ich das Dokument rechts (📄) – dort könnt ihr auch selbst weiterschreiben. Über „Teilen“ holst du Kollegen dazu.",
  thinking: "Denkt nach …",
  open3d: "3D-Modell öffnen",
  openView: "Ansicht öffnen",
  copy: "Kopieren",
  copied: "Kopiert",
  copyAnswer: "Antwort kopieren",
  regenerate: "↻ Neu generieren",
  regenerateTitle: "Antwort neu erzeugen",
  teamOnly: "Nur Team",
  placeholderAI: "Nachricht an die KI …",
  placeholderTeam: "Nachricht ans Team (die KI antwortet nicht) …",
  modelTitle: "KI-Modell (gilt für diesen Chat)",
  attachTitle: "Dateien anhängen (PDF, Word, Excel, Text, Bilder)",
  document: "📄 Dokument",
  documentTitle: "Dokument ein-/ausblenden",
  preview: "🧊 Vorschau",
  previewTitle: "3D-Modell / Ansicht ein-/ausblenden",
  teamOnlyButton: "👥 Nur Team",
  teamOnlyTitle: "Nachricht nur an die Kollegen, die KI antwortet nicht",
  stop: "■ Stopp",
  stopTitle: "Antwort abbrechen",
  sendTitle: "Senden (Enter)",
  connecting: "Verbindung wird hergestellt …",
  shareHint: "Kollegen sehen dann den ganzen Chat und das Dokument und schreiben live mit.",
  searchPeople: "Name oder E-Mail suchen …",
  nobodyFound:
    "Niemand gefunden. Einladen kann man Kollegen, die die App schon einmal geöffnet haben – schick ihnen den Link, danach erscheinen sie hier.",
  // document
  documentTitleBar: "📄 Dokument",
  hideDocument: "Dokument ausblenden",
  menu: "Chats",
  backToChat: "← Chat",
  fullView: "Groß anzeigen (Chat ausblenden)",
  exitFullView: "Chat wieder einblenden",
  docUpdated: "📄 Dokument aktualisiert – ansehen",
  previewReady: "🧊 Vorschau fertig – ansehen",
  documentLoading: "Dokument wird geladen …",
  download: "⬇ Herunterladen",
  downloading: "Lädt …",
  downloadFailed: "Download fehlgeschlagen: {msg}",
  word: "📝 Word (.docx)",
  wordHint: "zum Weiterbearbeiten",
  pdf: "📕 PDF",
  pdfHint: "über „Drucken → Als PDF speichern“",
  heading1: "Überschrift",
  heading2: "Zwischenüberschrift",
  bold: "F",
  boldTitle: "Fett",
  italic: "K",
  italicTitle: "Kursiv",
  bulletList: "• Liste",
  orderedList: "1. Liste",
  table: "Tabelle",
  insertTable: "Tabelle einfügen",
  addRow: "+ Zeile",
  addColumn: "+ Spalte",
  deleteRow: "− Zeile",
  deleteColumn: "− Spalte",
  undo: "Rückgängig",
  redo: "Wiederholen",
  saveVersion: "Version speichern",
  versions: "Versionen ({n})",
  versionPrompt: "Kurze Beschreibung der Version:",
  versionDefault: "Version gespeichert",
  noVersions: "Noch keine Versionen.",
  view: "Ansehen",
  restore: "Wiederherstellen",
  close: "Schließen",
  confirmRestore:
    "Version {id} („{summary}“) wiederherstellen? Der aktuelle Stand wird ersetzt – speichere ihn vorher als Version, wenn du ihn behalten willst.",
  versionTitle: "Version #{id}: {summary}",
  // preview
  olderVersions: "Frühere Versionen",
  current: "Aktuell",
  versionN: "Version {n}",
  resetView: "Ansicht zurücksetzen",
  stlTitle: "Als STL herunterladen (CAD, 3D-Druck)",
  copyCode: "Code kopieren",
  codeButton: "⧉ Code",
  hidePreview: "Vorschau ausblenden",
  askFix: "KI soll es beheben",
  fixMessage: "Die Vorschau „{title}“ zeigt einen Fehler: {error}\nBitte korrigiere den Code.",
  loadingPreview: "Lade Vorschau …",
  linkWarning: "Achtung: Dieser Link führt zu {host} und enthält auffällig viele Daten. Nur öffnen, wenn du weißt, wofür er ist.",
  parts: "{n} Teile",
  part: "1 Teil",
  previewHelp: "Ziehen = drehen, Rad = zoomen, Rechtsklick = verschieben",
  previewHelpTouch: "1 Finger = drehen, 2 Finger = zoomen/verschieben",
  // errors
  somethingWrong: "Da ist etwas schiefgelaufen.",
  reload: "Neu laden",
  signInFailed: "Anmeldung fehlgeschlagen: {msg}",
};
type Key = keyof typeof de;

const en: Record<Key, string> = {
  loading: "Loading …",
  newChat: "New chat",
  newChatButton: "+ New chat",
  today: "Today",
  yesterday: "Yesterday",
  last7: "Previous 7 days",
  older: "Older",
  shared: "Shared",
  rename: "Rename",
  delete: "Delete",
  leave: "Leave",
  noChats: "No chats yet.",
  newName: "New name:",
  confirmDeleteChat: "Delete chat “{name}” including its document and versions?",
  confirmLeaveChat: "Leave chat “{name}”?",
  hello: "Hello {name}!",
  startHint: "Start a new chat or open one from the list.",
  error: "Error: {msg}",
  profile: "Profile",
  theme: "Theme",
  themeLight: "Light",
  themeDark: "Dark",
  themeSystem: "System",
  language: "Language",
  signOut: "Sign out",
  doubleClickRename: "Double-click to rename",
  online: "online",
  createdChat: "created this chat",
  invite: "+ Invite",
  share: "Share",
  confirmLeave: "Leave this chat?",
  confirmRemove: "Remove {name} from this chat?",
  welcomeTitle: "How can I help?",
  welcomeText:
    "Just ask. For longer texts such as quotes or concepts I use the document on the right (📄) – you can edit it there yourselves. Use “Share” to bring in colleagues.",
  thinking: "Thinking …",
  open3d: "open 3D model",
  openView: "open view",
  copy: "Copy",
  copied: "Copied",
  copyAnswer: "Copy answer",
  regenerate: "↻ Regenerate",
  regenerateTitle: "Generate the answer again",
  teamOnly: "Team only",
  placeholderAI: "Message the AI …",
  placeholderTeam: "Message the team (the AI does not answer) …",
  modelTitle: "AI model (applies to this chat)",
  attachTitle: "Attach files (PDF, Word, Excel, text, images)",
  document: "📄 Document",
  documentTitle: "Show / hide the document",
  preview: "🧊 Preview",
  previewTitle: "Show / hide the 3D model / view",
  teamOnlyButton: "👥 Team only",
  teamOnlyTitle: "Message only your colleagues, the AI does not answer",
  stop: "■ Stop",
  stopTitle: "Stop the answer",
  sendTitle: "Send (Enter)",
  connecting: "Connecting …",
  shareHint: "Colleagues will see the whole chat and the document and can write along live.",
  searchPeople: "Search name or email …",
  nobodyFound:
    "Nobody found. You can invite colleagues who have opened the app before – send them the link, then they show up here.",
  documentTitleBar: "📄 Document",
  hideDocument: "Hide the document",
  menu: "Chats",
  backToChat: "← Chat",
  fullView: "Show large (hide the chat)",
  exitFullView: "Show the chat again",
  docUpdated: "📄 Document updated – view",
  previewReady: "🧊 Preview ready – view",
  documentLoading: "Loading document …",
  download: "⬇ Download",
  downloading: "Loading …",
  downloadFailed: "Download failed: {msg}",
  word: "📝 Word (.docx)",
  wordHint: "to keep editing",
  pdf: "📕 PDF",
  pdfHint: "via “Print → Save as PDF”",
  heading1: "Heading",
  heading2: "Subheading",
  bold: "B",
  boldTitle: "Bold",
  italic: "I",
  italicTitle: "Italic",
  bulletList: "• List",
  orderedList: "1. List",
  table: "Table",
  insertTable: "Insert table",
  addRow: "+ Row",
  addColumn: "+ Column",
  deleteRow: "− Row",
  deleteColumn: "− Column",
  undo: "Undo",
  redo: "Redo",
  saveVersion: "Save version",
  versions: "Versions ({n})",
  versionPrompt: "Short description of this version:",
  versionDefault: "Version saved",
  noVersions: "No versions yet.",
  view: "View",
  restore: "Restore",
  close: "Close",
  confirmRestore:
    "Restore version {id} (“{summary}”)? The current state will be replaced – save it as a version first if you want to keep it.",
  versionTitle: "Version #{id}: {summary}",
  olderVersions: "Earlier versions",
  current: "Current",
  versionN: "Version {n}",
  resetView: "Reset view",
  stlTitle: "Download as STL (CAD, 3D printing)",
  copyCode: "Copy code",
  codeButton: "⧉ Code",
  hidePreview: "Hide the preview",
  askFix: "Let the AI fix it",
  fixMessage: "The preview “{title}” shows an error: {error}\nPlease fix the code.",
  loadingPreview: "Loading preview …",
  linkWarning: "Caution: this link goes to {host} and carries a lot of data. Only open it if you know what it is for.",
  parts: "{n} parts",
  part: "1 part",
  previewHelp: "Drag = rotate, wheel = zoom, right-click = pan",
  previewHelpTouch: "1 finger = rotate, 2 fingers = zoom/pan",
  somethingWrong: "Something went wrong.",
  reload: "Reload",
  signInFailed: "Sign-in failed: {msg}",
};

const TEXTS: Record<Lang, Record<Key, string>> = { de, en };

/** Text lookup outside React (error pages before the app renders). */
export function translate(lang: Lang, key: Key, vars?: Record<string, string | number>): string {
  let s = TEXTS[lang][key] ?? TEXTS.de[key];
  for (const [k, v] of Object.entries(vars ?? {})) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

// ---- React ----
interface SettingsCtx {
  theme: Theme;
  setTheme(t: Theme): void;
  lang: Lang;
  setLang(l: Lang): void;
  t(key: Key, vars?: Record<string, string | number>): string;
  /** locale for dates/times */
  locale: string;
}
const Ctx = createContext<SettingsCtx | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(storedTheme);
  const [lang, setLangState] = useState<Lang>(storedLang);

  useEffect(() => {
    applyTheme(theme);
    if (theme !== "system") return;
    // follow the operating system while "System" is selected
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme("system");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [theme]);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const setTheme = useCallback((t: Theme) => {
    localStorage.setItem(THEME_KEY, t);
    setThemeState(t);
  }, []);
  const setLang = useCallback((l: Lang) => {
    localStorage.setItem(LANG_KEY, l);
    setLangState(l);
  }, []);

  const value = useMemo<SettingsCtx>(
    () => ({
      theme,
      setTheme,
      lang,
      setLang,
      t: (key, vars) => translate(lang, key, vars),
      locale: lang === "de" ? "de-DE" : "en-GB",
    }),
    [theme, lang, setTheme, setLang]
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSettings(): SettingsCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useSettings outside SettingsProvider");
  return ctx;
}

/** "Neuer Chat" is stored as the default title; show it in the chosen language. */
/** Phone-sized screen (sidebar as a drawer, document/preview full screen). */
export const MOBILE_QUERY = "(max-width: 760px)";
export function useIsMobile(): boolean {
  const [mobile, setMobile] = useState(() => matchMedia(MOBILE_QUERY).matches);
  useEffect(() => {
    const mq = matchMedia(MOBILE_QUERY);
    const on = () => setMobile(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return mobile;
}

export function useChatTitle() {
  const { t } = useSettings();
  return (name: string) => (name === "Neuer Chat" ? t("newChat") : name);
}
