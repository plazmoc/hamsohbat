import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import { MAX_NICK, toFa } from "../lib/identity";

interface RoomSummary {
  id: string;
  title: string;
  emoji: string;
  tagline: string;
  accent: string;
  online: number;
}

interface LobbyProps {
  nickname: string;
  onNicknameChange: (nickname: string) => void;
}

const SKELETON_COUNT = 5;

function extractRoomId(raw: string): string | null {
  const text = raw.trim();
  const hashMatch = text.match(/#\/r\/([a-z0-9-]{2,40})/i);
  if (hashMatch) return hashMatch[1].toLowerCase();
  if (/^[a-z0-9-]{2,40}$/i.test(text)) return text.toLowerCase();
  return null;
}

export function Lobby({ nickname, onNicknameChange }: LobbyProps) {
  const [rooms, setRooms] = useState<RoomSummary[] | null>(null);
  const [roomsError, setRoomsError] = useState(false);
  const [nickError, setNickError] = useState<string | null>(null);
  const [roomTitle, setRoomTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [joinCode, setJoinCode] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);

  const nickInputRef = useRef<HTMLInputElement | null>(null);

  const loadRooms = useCallback(async () => {
    setRoomsError(false);
    try {
      const res = await fetch("/api/rooms", {
        headers: { accept: "application/json" },
      });
      if (!res.ok) throw new Error("bad status");
      const data = (await res.json()) as { rooms?: unknown };
      if (!Array.isArray(data.rooms)) throw new Error("bad payload");
      setRooms(data.rooms as RoomSummary[]);
    } catch {
      setRoomsError(true);
    }
  }, []);

  useEffect(() => {
    void loadRooms();
  }, [loadRooms]);

  const goRoom = (id: string) => {
    window.location.hash = `#/r/${id}`;
  };

  const requireNick = (): boolean => {
    const value = nickname.trim();
    if ([...value].length < 2) {
      setNickError("اول یک اسم مستعار (حداقل ۲ حرف) برای خودت بنویس");
      nickInputRef.current?.focus();
      return false;
    }
    setNickError(null);
    return true;
  };

  const createPrivate = async (e: FormEvent) => {
    e.preventDefault();
    if (creating || !requireNick()) return;
    setCreating(true);
    setCreateError(null);
    try {
      const res = await fetch("/api/rooms", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: roomTitle.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        id?: string;
        message?: string;
      };
      if (!res.ok || typeof data.id !== "string") {
        setCreateError(data.message ?? "ساختن اتاق ممکن نشد؛ دوباره امتحان کن");
        return;
      }
      goRoom(data.id);
    } catch {
      setCreateError("ارتباط با سرور برقرار نشد؛ اینترنتت رو چک کن");
    } finally {
      setCreating(false);
    }
  };

  const joinByCode = (e: FormEvent) => {
    e.preventDefault();
    if (!requireNick()) return;
    const id = extractRoomId(joinCode);
    if (!id) {
      setJoinError("این کد یا لینک درست نیست");
      return;
    }
    setJoinError(null);
    goRoom(id);
  };

  return (
    <div className="app lobby">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            💬
          </span>
          <span className="brand-text">
            <strong>هم‌صحبت</strong>
            <small>اتاق‌های گپ شبانه، بدون ثبت‌نام</small>
          </span>
        </div>

        <label className="nick-field">
          <span className="nick-label">اسم مستعارت</span>
          <input
            ref={nickInputRef}
            className="nick-input"
            value={nickname}
            onChange={(e) => {
              onNicknameChange(e.target.value);
              setNickError(null);
            }}
            maxLength={MAX_NICK}
            placeholder="مثلاً: مسافر شب"
            aria-label="اسم مستعار"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
      </header>

      {nickError && (
        <p className="form-error nick-error" role="alert">
          {nickError}
        </p>
      )}

      <main className="main">
        <section className="lobby-hero glass">
          <div className="hero-copy">
            <span className="eyebrow">امشب کجا بشینیم؟</span>
            <h1>یه اتاق انتخاب کن، یه اسم بذار، شروع کن به حرف زدن</h1>
            <p className="muted">
              اتاق‌های عمومی همیشه بازن؛ اتاق خصوصی هم می‌تونی بسازی و لینکش رو
              فقط برای دوستات بفرستی.
            </p>
          </div>
          <div className="hero-bubbles" aria-hidden="true">
            <span className="bubble b1">سلام 🌙</span>
            <span className="bubble b2">کسی بیداره؟</span>
            <span className="bubble b3">شب امتحانه 😅</span>
          </div>
        </section>

        <section className="rooms-section" aria-labelledby="public-rooms-title">
          <div className="section-head">
            <h2 id="public-rooms-title">اتاق‌های عمومی</h2>
            <span className="muted small">همین حالا آنلاین</span>
          </div>

          {roomsError ? (
            <div className="glass rooms-error">
              <span>لیست اتاق‌ها الان لود نشد.</span>
              <button type="button" className="btn" onClick={() => void loadRooms()}>
                تلاش دوباره
              </button>
            </div>
          ) : !rooms ? (
            <div className="rooms-grid" aria-hidden="true">
              {Array.from({ length: SKELETON_COUNT }, (_, i) => (
                <div key={i} className="room-card glass is-skeleton">
                  <span className="skeleton sk-emoji" />
                  <div className="room-info">
                    <span className="skeleton sk-line" />
                    <span className="skeleton sk-line is-short" />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rooms-grid">
              {rooms.map((room) => (
                <a
                  key={room.id}
                  href={`#/r/${room.id}`}
                  className="room-card glass"
                  style={{ "--rc": room.accent } as CSSProperties}
                  onClick={(e) => {
                    e.preventDefault();
                    if (requireNick()) goRoom(room.id);
                  }}
                >
                  <span className="room-emoji" aria-hidden="true">
                    {room.emoji}
                  </span>
                  <div className="room-info">
                    <strong>{room.title}</strong>
                    <small>{room.tagline}</small>
                  </div>
                  <span className={`room-online ${room.online > 0 ? "is-on" : ""}`}>
                    <span className="dot" aria-hidden="true" />
                    {room.online > 0 ? `${toFa(room.online)} آنلاین` : "خلوته"}
                  </span>
                </a>
              ))}
            </div>
          )}
        </section>

        <section className="private-grid">
          <form className="glass private-card" onSubmit={createPrivate}>
            <span className="eyebrow">فقط برای دوستات</span>
            <h3>🔒 اتاق خصوصی بساز</h3>
            <p className="muted">
              یه اتاق با لینک اختصاصی؛ هر کی لینک رو داشته باشه می‌تونه بیاد
              داخل.
            </p>
            <div className="private-row">
              <input
                className="input"
                value={roomTitle}
                onChange={(e) => {
                  setRoomTitle(e.target.value);
                  setCreateError(null);
                }}
                maxLength={30}
                placeholder="اسم اتاق (اختیاری)"
                aria-label="اسم اتاق خصوصی"
              />
              <button className="btn btn-primary" type="submit" disabled={creating}>
                {creating ? "داره ساخته می‌شه…" : "ساختن اتاق"}
              </button>
            </div>
            {createError && (
              <p className="form-error" role="alert">
                {createError}
              </p>
            )}
          </form>

          <form className="glass private-card" onSubmit={joinByCode}>
            <span className="eyebrow">از قبل لینک داری؟</span>
            <h3>🔑 ورود با کد یا لینک</h3>
            <p className="muted">
              لینک اتاق خصوصی یا کدش (مثل p-xxxxxxxxxxxxxxxx) رو بذار اینجا.
            </p>
            <div className="private-row">
              <input
                className="input"
                value={joinCode}
                onChange={(e) => {
                  setJoinCode(e.target.value);
                  setJoinError(null);
                }}
                placeholder="لینک یا کد اتاق"
                aria-label="لینک یا کد اتاق"
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
              />
              <button className="btn" type="submit">
                ورود
              </button>
            </div>
            {joinError && (
              <p className="form-error" role="alert">
                {joinError}
              </p>
            )}
          </form>
        </section>
      </main>

      <footer className="footer">
        بدون ثبت‌نام و بدون ذخیره‌ی اطلاعات شخصی · پیام‌ها حداکثر ۲۴ ساعت
        می‌مونن · روی پلن رایگان کلادفلر
      </footer>
    </div>
  );
}
