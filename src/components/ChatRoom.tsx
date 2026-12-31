import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { MAX_NICK, colorFor, initialOf, toFa } from "../lib/identity";
import { dayLabel, tehranDayKey } from "../lib/time";
import { useChat, type ChatMessage } from "../lib/useChat";
import { MessageRow } from "./MessageRow";

const MAX_TEXT = 500;
const GROUP_WINDOW_MS = 3 * 60_000;

interface ChatRoomProps {
  roomId: string;
  nickname: string;
  cid: string;
  onNicknameChange: (nickname: string) => void;
}

export function ChatRoom({
  roomId,
  nickname,
  cid,
  onNicknameChange,
}: ChatRoomProps) {
  const trimmedNick = nickname.trim();
  const hasNick = [...trimmedNick].length >= 2;

  const chat = useChat(roomId, trimmedNick, cid, hasNick);
  const {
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
  } = chat;

  const [draft, setDraft] = useState("");
  const [membersOpen, setMembersOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [newNick, setNewNick] = useState(nickname);
  const [nickErr, setNickErr] = useState<string | null>(null);
  const [confirmReport, setConfirmReport] = useState<string | null>(null);

  const listRef = useRef<HTMLDivElement | null>(null);
  const stickToBottom = useRef(true);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const headRef = useRef<HTMLElement | null>(null);
  const lastTypingSent = useRef(0);
  const typingStopTimer = useRef<number | null>(null);

  /* ------------------------- ریست با عوض شدن اتاق ------------------------- */
  useEffect(() => {
    setDraft("");
    setMembersOpen(false);
    setConfirmReport(null);
    stickToBottom.current = true;
  }, [roomId]);

  /* --------------------------- اسکرول هوشمند ---------------------------- */
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [timeline, typing, status]);

  const handleScroll = () => {
    const el = listRef.current;
    if (!el) return;
    stickToBottom.current =
      el.scrollHeight - el.scrollTop - el.clientHeight < 140;
  };

  /* ------------------------- بزرگ شدن خودکار textarea -------------------- */
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [draft]);

  /* --------------------------- اعلام «در حال نوشتن» ---------------------- */
  const stopTyping = useCallback(() => {
    if (typingStopTimer.current !== null) {
      window.clearTimeout(typingStopTimer.current);
      typingStopTimer.current = null;
    }
    if (lastTypingSent.current !== 0) {
      lastTypingSent.current = 0;
      sendTyping(false);
    }
  }, [sendTyping]);

  useEffect(
    () => () => {
      if (typingStopTimer.current !== null) {
        window.clearTimeout(typingStopTimer.current);
      }
    },
    [],
  );

  const handleDraftChange = (value: string) => {
    setDraft(value);
    const now = Date.now();
    if (value.trim().length > 0 && status === "open") {
      if (now - lastTypingSent.current > 1800) {
        lastTypingSent.current = now;
        sendTyping(true);
      }
      if (typingStopTimer.current !== null) {
        window.clearTimeout(typingStopTimer.current);
      }
      typingStopTimer.current = window.setTimeout(() => {
        lastTypingSent.current = 0;
        typingStopTimer.current = null;
        sendTyping(false);
      }, 3500);
    } else {
      stopTyping();
    }
  };

  /* ------------------------------- ارسال -------------------------------- */
  const doSend = () => {
    const text = draft.trim();
    if (!text || status !== "open") return;
    if (sendChat(text)) {
      setDraft("");
      stopTyping();
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    doSend();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      doSend();
    }
  };

  /* ------------------------------- گزارش -------------------------------- */
  useEffect(() => {
    if (!confirmReport) return;
    const timer = window.setTimeout(() => setConfirmReport(null), 3500);
    return () => window.clearTimeout(timer);
  }, [confirmReport]);

  const handleReport = (id: string) => {
    if (confirmReport === id) {
      sendReport(id);
      setConfirmReport(null);
    } else {
      setConfirmReport(id);
    }
  };

  /* --------------------------- بستن لیست اعضا --------------------------- */
  useEffect(() => {
    if (!membersOpen) return;
    const onDown = (e: MouseEvent) => {
      if (
        headRef.current &&
        e.target instanceof Node &&
        !headRef.current.contains(e.target)
      ) {
        setMembersOpen(false);
      }
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setMembersOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [membersOpen]);

  /* ------------------------------ کپی لینک ------------------------------- */
  const copyLink = async () => {
    const url = `${window.location.origin}${window.location.pathname}#/r/${roomId}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      window.prompt("این لینک را کپی کن:", url);
    }
  };

  /* ------------------------- ورود / تغییر اسم مستعار --------------------- */
  const submitNick = (e: FormEvent) => {
    e.preventDefault();
    const value = newNick.replace(/\s+/g, " ").trim();
    const len = [...value].length;
    if (len < 2) {
      setNickErr("اسم مستعار باید حداقل ۲ کاراکتر باشد");
      return;
    }
    if (len > MAX_NICK) {
      setNickErr(`اسم مستعار حداکثر ${MAX_NICK} کاراکتر`);
      return;
    }
    setNickErr(null);
    onNicknameChange(value);
    retry();
  };

  /* ------------------------------ رندر پیام‌ها ---------------------------- */
  const rows: ReactNode[] = [];
  let lastDay = "";
  let prev: ChatMessage | null = null;
  for (const item of timeline) {
    if (item.kind === "system") {
      prev = null;
      rows.push(
        <div key={item.id} className="sys-line">
          <span>
            {item.nickname} {item.event === "join" ? "وارد اتاق شد" : "از اتاق رفت"}
          </span>
        </div>,
      );
      continue;
    }
    const message = item.message;
    const day = tehranDayKey(message.createdAt);
    if (day !== lastDay) {
      lastDay = day;
      prev = null;
      rows.push(
        <div key={`day-${day}-${message.id}`} className="day-sep">
          <span>{dayLabel(message.createdAt)}</span>
        </div>,
      );
    }
    const mine = message.cid === cid;
    const compact =
      !!prev &&
      prev.cid === message.cid &&
      message.createdAt - prev.createdAt < GROUP_WINDOW_MS;
    rows.push(
      <MessageRow
        key={message.id}
        message={message}
        mine={mine}
        compact={compact}
        confirming={confirmReport === message.id}
        onReport={handleReport}
      />,
    );
    prev = message;
  }

  /* ------------------------------- وضعیت‌ها ------------------------------- */
  const needsJoin = !hasNick;
  const showNameGate = !needsJoin && status === "name_rejected";
  const showReplaced = !needsJoin && status === "replaced";
  const showNotFound = !needsJoin && status === "not_found";

  let gate: ReactNode = null;
  if (needsJoin || showNameGate) {
    const errorText = nickErr ?? (showNameGate ? nameError : null);
    gate = (
      <div className="chat-gate">
        <form className="gate-card" onSubmit={submitNick}>
          <span className="gate-emoji" aria-hidden="true">
            {showNameGate ? "🙈" : "👋"}
          </span>
          <h2>
            {showNameGate
              ? "این اسم توی اتاق گرفته شده"
              : "با چه اسمی وارد اتاق بشی؟"}
          </h2>
          <p className="muted">
            {showNameGate
              ? "یکی دیگه انتخاب کن؛ اسمی که نوشتی الان توی اتاق هست."
              : "یک اسم مستعار که توی اتاق دیده می‌شه. بعداً هم می‌تونی عوضش کنی."}
          </p>
          <input
            className="input"
            value={newNick}
            onChange={(e) => {
              setNewNick(e.target.value);
              setNickErr(null);
            }}
            maxLength={MAX_NICK}
            placeholder="مثلاً: مسافر شب"
            aria-label="اسم مستعار"
            autoFocus
          />
          {errorText && <p className="form-error">{errorText}</p>}
          <button className="btn btn-primary btn-lg" type="submit">
            ورود به اتاق
          </button>
          <a className="gate-link" href="#/">
            → برگشت به اتاق‌ها
          </a>
        </form>
      </div>
    );
  } else if (showReplaced) {
    gate = (
      <div className="chat-gate">
        <div className="gate-card">
          <span className="gate-emoji" aria-hidden="true">
            🪟
          </span>
          <h2>از یک تب دیگر وارد شدی</h2>
          <p className="muted">
            اتاق در تب یا دستگاه دیگری با همین شناسه باز شده. اگر می‌خوای
            همین‌جا بمونی، دوباره وصل شو.
          </p>
          <button
            className="btn btn-primary btn-lg"
            type="button"
            onClick={retry}
          >
            اتصال دوباره
          </button>
          <a className="gate-link" href="#/">
            → برگشت به اتاق‌ها
          </a>
        </div>
      </div>
    );
  } else if (showNotFound) {
    gate = (
      <div className="chat-gate">
        <div className="gate-card">
          <span className="gate-emoji" aria-hidden="true">
            🫥
          </span>
          <h2>این اتاق پیدا نشد</h2>
          <p className="muted">
            شاید لینک اشتباهه یا اتاق هنوز ساخته نشده. از اتاق‌های عمومی یکی رو
            انتخاب کن یا خودت اتاق خصوصی بساز.
          </p>
          <a className="btn btn-primary btn-lg" href="#/">
            برگشت به اتاق‌ها
          </a>
        </div>
      </div>
    );
  }

  const online = status === "open" ? members.length : room?.online ?? 0;
  const connected = status === "open";
  const showBanner = !needsJoin && (status === "connecting" || status === "reconnecting");

  const typingText =
    typing.length === 1
      ? `${typing[0].nickname} دارد می‌نویسد`
      : typing.length === 2
        ? `${typing[0].nickname} و ${typing[1].nickname} دارند می‌نویسند`
        : `${toFa(typing.length)} نفر دارند می‌نویسند`;

  const title = room?.title ?? (showNotFound ? "اتاق پیدا نشد" : "در حال اتصال…");
  const subtitle = room?.private
    ? "اتاق خصوصی • فقط با لینک"
    : room?.tagline ?? "";

  return (
    <div className="chat-shell">
      <header className="chat-head glass" ref={headRef}>
        <a className="icon-btn" href="#/" aria-label="بازگشت به اتاق‌ها" title="بازگشت">
          →
        </a>

        <div className="chat-title">
          <span className="chat-emoji" aria-hidden="true">
            {room?.emoji ?? "💬"}
          </span>
          <div className="chat-title-text">
            <strong>{title}</strong>
            {subtitle && <small>{subtitle}</small>}
          </div>
        </div>

        <div className="chat-actions">
          <span className={`badge ${online > 0 ? "badge-online" : ""}`}>
            <span className="dot" aria-hidden="true" />
            {toFa(online)} آنلاین
          </span>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setMembersOpen((v) => !v)}
            aria-expanded={membersOpen}
            aria-haspopup="dialog"
          >
            👥 <span className="hide-sm">اعضا</span>
          </button>
          {room?.private && (
            <button type="button" className="btn btn-ghost" onClick={copyLink}>
              {copied ? "✓" : "🔗"}{" "}
              <span className="hide-sm">{copied ? "کپی شد" : "کپی لینک"}</span>
            </button>
          )}
        </div>

        {membersOpen && (
          <div className="members-pop glass" role="dialog" aria-label="اعضای آنلاین">
            <div className="members-head">
              <span>اعضای آنلاین</span>
              <span>{toFa(members.length)} نفر</span>
            </div>
            <ul className="members-list">
              {members.map((member) => (
                <li
                  key={member.cid}
                  className="member"
                  style={{ "--mc": colorFor(member.cid) } as CSSProperties}
                >
                  <span className="member-avatar" aria-hidden="true">
                    {initialOf(member.nickname)}
                  </span>
                  <span className="member-name">{member.nickname}</span>
                  {member.cid === cid && <span className="member-you">(تو)</span>}
                </li>
              ))}
              {members.length === 0 && (
                <li className="members-empty">هنوز کسی آنلاین نیست</li>
              )}
            </ul>
          </div>
        )}
      </header>

      <div className="chat-card glass">
        {showBanner && (
          <div className="conn-banner" role="status">
            <span className="spinner" aria-hidden="true" />
            {status === "reconnecting"
              ? "ارتباط قطع شد؛ در حال اتصال دوباره…"
              : "در حال اتصال به اتاق…"}
          </div>
        )}

        <div className="messages" ref={listRef} onScroll={handleScroll}>
          {connected && timeline.length === 0 && (
            <div className="chat-empty">
              <span aria-hidden="true">🌙</span>
              <strong>اتاق ساکته؛ اولین حرف رو تو بزن</strong>
              <small>یک سلام و احوال‌پرسی ساده بهترین شروعیه</small>
            </div>
          )}

          {rows}

          {typing.length > 0 && (
            <div className="typing-line" aria-live="polite">
              <span className="typing-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span>{typingText}</span>
            </div>
          )}
        </div>

        {notice && (
          <div
            key={notice.key}
            className={`toast ${notice.tone === "error" ? "is-error" : "is-ok"}`}
            role="status"
          >
            {notice.text}
          </div>
        )}

        <form className="chat-composer" onSubmit={onSubmit}>
          <div className="composer-box">
            <textarea
              ref={textareaRef}
              className="chat-input"
              value={draft}
              onChange={(e) => handleDraftChange(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder={
                connected
                  ? "پیامت رو بنویس…"
                  : "برای نوشتن باید به اتاق وصل باشی…"
              }
              maxLength={MAX_TEXT}
              rows={1}
              disabled={!connected}
              aria-label="متن پیام"
            />
            <div className="composer-foot">
              <span className="composer-hint">
                Enter ارسال · Shift+Enter خط جدید
              </span>
              <span
                className={`counter ${draft.length > MAX_TEXT - 60 ? "is-near" : ""}`}
              >
                {toFa(draft.length)}/{toFa(MAX_TEXT)}
              </span>
            </div>
          </div>
          <button
            type="submit"
            className="btn btn-primary send-btn"
            disabled={!connected || draft.trim().length === 0}
          >
            ارسال
          </button>
        </form>

        {gate}
      </div>
    </div>
  );
}
