import { useCallback, useEffect, useRef, useState } from "react";
import { api, ticket, wsUrl, type ChatMessage, type Preview, type Room, type User, type Version } from "./api";

export interface RoomChat {
  messages: ChatMessage[];
  /** AI answer being written right now (streamed) */
  streaming: { id: string; text: string } | null;
  aiBusy: boolean;
  online: { id: string; name: string }[];
  connected: boolean;
  /** Server notice for this user (e.g. AI request limit reached) */
  notice: string | null;
  send(text: string, toAI: boolean, fileIds?: string[]): void;
  stop(): void;
  regenerate(): void;
}

interface Callbacks {
  onVersion?(v: Version): void;
  onPreview?(p: Preview): void;
  onMembers?(m: User[]): void;
  onRoom?(r: Room): void;
  onRemoved?(): void;
}

/** Live chat of a room: history, new messages, streamed AI answers, presence. */
export function useRoomChat(roomId: string, callbacks: Callbacks): RoomChat {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [streaming, setStreaming] = useState<{ id: string; text: string } | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [online, setOnline] = useState<{ id: string; name: string }[]>([]);
  const [connected, setConnected] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const socket = useRef<WebSocket | null>(null);
  const cb = useRef(callbacks);
  cb.current = callbacks;

  useEffect(() => {
    let closed = false;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setMessages([]);
    setStreaming(null);

    const connect = async () => {
      try {
        // (Re)load the history first, then follow live.
        const history = await api<ChatMessage[]>("GET", `/rooms/${roomId}/messages`);
        if (closed) return;
        setMessages(history);
        const ws = new WebSocket(wsUrl(`/ws/chat/${roomId}?ticket=${await ticket(roomId)}`));
        socket.current = ws;
        ws.onopen = () => {
          retry = 0;
          setConnected(true);
        };
        ws.onmessage = (e) => {
          const ev = JSON.parse(String(e.data));
          switch (ev.type) {
            case "message":
              setMessages((m) => (m.some((x) => x.id === ev.message.id) ? m : [...m, ev.message]));
              if (ev.message.kind === "ai") setStreaming((s) => (s?.id === ev.message.id ? null : s));
              break;
            case "deleted":
              setMessages((m) => m.filter((x) => x.id !== ev.id));
              break;
            case "ai_delta":
              setStreaming((s) => (s && s.id === ev.id ? { id: ev.id, text: s.text + ev.delta } : { id: ev.id, text: ev.delta }));
              break;
            case "ai_status":
              setAiBusy(ev.busy);
              if (!ev.busy) setStreaming(null);
              break;
            case "presence":
              setOnline(ev.online);
              break;
            case "version":
              cb.current.onVersion?.(ev.version);
              break;
            case "preview":
              cb.current.onPreview?.(ev.preview);
              break;
            case "members":
              cb.current.onMembers?.(ev.members);
              break;
            case "room":
              cb.current.onRoom?.(ev.room);
              break;
            case "error":
              setNotice(String(ev.message ?? ""));
              setTimeout(() => setNotice(null), 8000);
              break;
          }
        };
        ws.onclose = (e) => {
          setConnected(false);
          if (closed) return;
          if (e.code === 4003) return cb.current.onRemoved?.();
          timer = setTimeout(connect, Math.min(1000 * 2 ** retry++, 15000));
        };
      } catch (e: any) {
        if (closed) return;
        if (e?.status === 404) return cb.current.onRemoved?.();
        timer = setTimeout(connect, Math.min(1000 * 2 ** retry++, 15000));
      }
    };
    connect();

    return () => {
      closed = true;
      clearTimeout(timer);
      socket.current?.close();
      socket.current = null;
    };
  }, [roomId]);

  const send = useCallback((text: string, toAI: boolean, fileIds: string[] = []) => {
    socket.current?.send(JSON.stringify({ type: "send", text, toAI, fileIds }));
  }, []);
  const stop = useCallback(() => socket.current?.send(JSON.stringify({ type: "stop" })), []);
  const regenerate = useCallback(() => socket.current?.send(JSON.stringify({ type: "regenerate" })), []);

  return { messages, streaming, aiBusy, online, connected, notice, send, stop, regenerate };
}
