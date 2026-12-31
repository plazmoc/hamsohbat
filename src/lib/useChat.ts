import { useCallback, useEffect, useRef, useState } from "react";

export interface ChatMessage {
  id: string;
  cid: string;
  nickname: string;
  text: string;
  createdAt: number;
}

export interface RoomMeta {
  id: string;
  title: string;
  emoji: string;
  tagline: string;
  private: boolean;
  online: number;
}

export interface Member {
  cid: string;
  nickname: string;
}

export type TimelineItem =
  | { kind: "msg"; message: ChatMessage }
  | { kind: "system"; id: string; event: "join" | "leave"; nickname: string };

export type ChatStatus =
  | "connecting"
  | "open"
  | "reconnecting"
  | "name_rejected"
  | "replaced"
  | "not_found"
  | "error";

export interface ChatNotice {
  tone: "error" | "ok";
  text: string;
  key: number;
}

const MAX_TIMELINE = 300;
const TYPING_TTL_MS = 5000;

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object";
}

function isMessage(v: unknown): v is ChatMessage {
  return (
    isRecord(v) &&
    typeof v.id === "string" &&
    typeof v.cid === "string" &&
    typeof v.nickname === "string" &&
    typeof v.text === "string" &&
    typeof v.createdAt === "number"
  );
}

function isMember(v: unknown): v is Member {
  return isRecord(v) && typeof v.cid === "string" && typeof v.nickname === "string";
}

/**
 * اتصال زنده به یک اتاق چت:
 *  - اول از /api/room مطمئن می‌شویم اتاق وجود دارد
 *  - بعد WebSocket را باز می‌کنیم و پیام join را می‌فرستیم
 *  - در صورت قطع شدن، با تأخیر فزاینده دوباره وصل می‌شویم
 */
export function useChat(
  roomId: string,
  nickname: string,
  cid: string,
  enabled: boolean,
) {
  const [status, setStatus] = useState<ChatStatus>("connecting");
  const [room, setRoom] = useState<RoomMeta | null>(null);
  const [timeline, setTimeline] = useState<TimelineItem[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [typing, setTyping] = useState<Member[]>([]);
  const [notice, setNotice] = useState<ChatNotice | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const typingTimers = useRef<Map<string, number>>(new Map());
  const noticeKey = useRef(0);
  const nicknameRef = useRef(nickname);
  nicknameRef.current = nickname;

  const pushNotice = useCallback((tone: ChatNotice["tone"], text: string) => {
    noticeKey.current += 1;
    setNotice({ tone, text, key: noticeKey.current });
  }, []);

  // پاک شدن خودکار پیام‌های کوتاه (خطا/اطلاع)
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!enabled || !roomId) return;

    let disposed = false;
    let ws: WebSocket | null = null;
    let retryTimer: number | null = null;
    let attempt = 0;

    setStatus("connecting");
    setRoom(null);
    setTimeline([]);
    setMembers([]);
    setTyping([]);
    setNotice(null);
    setNameError(null);

    const clearTypingTimers = () => {
      for (const timer of typingTimers.current.values()) {
        window.clearTimeout(timer);
      }
      typingTimers.current.clear();
    };

    const removeTyping = (memberCid: string) => {
      const timer = typingTimers.current.get(memberCid);
      if (timer !== undefined) {
        window.clearTimeout(timer);
        typingTimers.current.delete(memberCid);
      }
      setTyping((prev) => prev.filter((m) => m.cid !== memberCid));
    };

    const upsertTyping = (member: Member) => {
      setTyping((prev) => {
        const exists = prev.some((m) => m.cid === member.cid);
        const next = exists
          ? prev.map((m) => (m.cid === member.cid ? member : m))
          : [...prev, member];
        return next.slice(-6);
      });
      const old = typingTimers.current.get(member.cid);
      if (old !== undefined) window.clearTimeout(old);
      const timer = window.setTimeout(() => {
        typingTimers.current.delete(member.cid);
        setTyping((prev) => prev.filter((m) => m.cid !== member.cid));
      }, TYPING_TTL_MS);
      typingTimers.current.set(member.cid, timer);
    };

    function handle(msg: Record<string, unknown>): void {
      switch (msg.type) {
        case "welcome": {
          const info = msg.room;
          if (isRecord(info) && typeof info.id === "string") {
            setRoom({
              id: info.id,
              title: typeof info.title === "string" ? info.title : "اتاق",
              emoji: typeof info.emoji === "string" ? info.emoji : "💬",
              tagline: typeof info.tagline === "string" ? info.tagline : "",
              private: info.private === true,
              online: typeof msg.online === "number" ? msg.online : 0,
            });
          }
          const list = Array.isArray(msg.messages)
            ? msg.messages.filter(isMessage)
            : [];
          setTimeline(
            list
              .map((message) => ({ kind: "msg", message }) as TimelineItem)
              .slice(-MAX_TIMELINE),
          );
          setMembers(
            Array.isArray(msg.members) ? msg.members.filter(isMember) : [],
          );
          clearTypingTimers();
          setTyping([]);
          setNameError(null);
          setStatus("open");
          break;
        }
        case "chat": {
          const message = msg.message;
          if (!isMessage(message)) break;
          removeTyping(message.cid);
          setTimeline((prev) => {
            const duplicate = prev.some(
              (it) => it.kind === "msg" && it.message.id === message.id,
            );
            if (duplicate) return prev;
            const item: TimelineItem = { kind: "msg", message };
            return [...prev, item].slice(-MAX_TIMELINE);
          });
          break;
        }
        case "system": {
          if (msg.kind !== "join" && msg.kind !== "leave") break;
          if (typeof msg.nickname !== "string") break;
          const item: TimelineItem = {
            kind: "system",
            id: `s-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            event: msg.kind,
            nickname: msg.nickname,
          };
          setTimeline((prev) => [...prev, item].slice(-MAX_TIMELINE));
          break;
        }
        case "presence": {
          const list = Array.isArray(msg.members)
            ? msg.members.filter(isMember)
            : [];
          setMembers(list);
          const ids = new Set(list.map((m) => m.cid));
          setTyping((prev) => prev.filter((m) => ids.has(m.cid)));
          break;
        }
        case "typing": {
          if (typeof msg.cid !== "string" || typeof msg.nickname !== "string") {
            break;
          }
          if (msg.cid === cid) break;
          if (msg.typing === true) {
            upsertTyping({ cid: msg.cid, nickname: msg.nickname });
          } else {
            removeTyping(msg.cid);
          }
          break;
        }
        case "chat:hidden": {
          if (typeof msg.id !== "string") break;
          setTimeline((prev) =>
            prev.filter(
              (it) => !(it.kind === "msg" && it.message.id === msg.id),
            ),
          );
          break;
        }
        case "notice": {
          if (typeof msg.message === "string") pushNotice("ok", msg.message);
          break;
        }
        case "error": {
          if (msg.code === "nickname") {
            if (typeof msg.message === "string") setNameError(msg.message);
            break;
          }
          if (typeof msg.message === "string") pushNotice("error", msg.message);
          break;
        }
        default:
          break;
      }
    }

    function scheduleRetry(): void {
      if (disposed) return;
      const delay = Math.min(1000 * 2 ** attempt, 10_000) + Math.random() * 400;
      attempt += 1;
      retryTimer = window.setTimeout(() => {
        void connect();
      }, delay);
    }

    function openSocket(): void {
      if (disposed) return;
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const url = `${proto}//${window.location.host}/api/ws?room=${encodeURIComponent(
        roomId,
      )}&cid=${encodeURIComponent(cid)}`;

      let sock: WebSocket;
      try {
        sock = new WebSocket(url);
      } catch {
        setStatus("reconnecting");
        scheduleRetry();
        return;
      }
      ws = sock;
      wsRef.current = sock;

      sock.onopen = () => {
        if (disposed) {
          sock.close();
          return;
        }
        attempt = 0;
        sock.send(JSON.stringify({ type: "join", nickname: nicknameRef.current }));
      };

      sock.onmessage = (event) => {
        if (typeof event.data !== "string") return;
        let msg: unknown;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }
        if (isRecord(msg)) handle(msg);
      };

      sock.onclose = (event) => {
        if (disposed || ws !== sock) return;
        ws = null;
        wsRef.current = null;
        clearTypingTimers();
        setTyping([]);
        if (event.code === 4002) {
          setStatus("name_rejected");
          return;
        }
        if (event.code === 4001) {
          setStatus("replaced");
          return;
        }
        setStatus("reconnecting");
        scheduleRetry();
      };

      sock.onerror = () => {
        try {
          sock.close();
        } catch {
          /* already closed */
        }
      };
    }

    async function connect(): Promise<void> {
      if (disposed) return;
      try {
        const res = await fetch(`/api/room?id=${encodeURIComponent(roomId)}`, {
          headers: { accept: "application/json" },
        });
        if (disposed) return;
        if (res.status === 404) {
          setStatus("not_found");
          return;
        }
        if (!res.ok) {
          setStatus("reconnecting");
          scheduleRetry();
          return;
        }
        const info = (await res.json()) as RoomMeta;
        if (disposed) return;
        if (info && typeof info.id === "string") setRoom(info);
        openSocket();
      } catch {
        if (disposed) return;
        setStatus("reconnecting");
        scheduleRetry();
      }
    }

    void connect();

    return () => {
      disposed = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      clearTypingTimers();
      const sock = ws;
      ws = null;
      wsRef.current = null;
      if (sock) {
        sock.onopen = null;
        sock.onmessage = null;
        sock.onclose = null;
        sock.onerror = null;
        try {
          sock.close();
        } catch {
          /* already closed */
        }
      }
    };
  }, [roomId, nickname, cid, enabled, nonce, pushNotice]);

  const sendChat = useCallback(
    (text: string): boolean => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        pushNotice("error", "ارتباط قطع است؛ یک لحظه صبر کن و دوباره بفرست");
        return false;
      }
      ws.send(JSON.stringify({ type: "chat", text }));
      return true;
    },
    [pushNotice],
  );

  const sendTyping = useCallback((typingNow: boolean): void => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: "typing", typing: typingNow }));
  }, []);

  const sendReport = useCallback(
    (id: string): void => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        pushNotice("error", "برای گزارش باید به اتاق وصل باشی");
        return;
      }
      ws.send(JSON.stringify({ type: "report", id }));
    },
    [pushNotice],
  );

  const retry = useCallback(() => {
    setNonce((n) => n + 1);
  }, []);

  return {
    status,
    room,
    timeline,
    members,
    typing,
    notice,
    nameError,
    sendChat,
    sendTyping,
    sendReport,
    retry,
  };
}
