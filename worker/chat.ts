import { DurableObject } from "cloudflare:workers";
import { isPrivateRoom, publicRoom } from "./rooms";

export interface Env {
  CHAT: DurableObjectNamespace<ChatRoom>;
  ASSETS: Fetcher;
}

interface MessageRow {
  id: string;
  cid: string;
  nickname: string;
  text: string;
  created_at: number;
  hidden: number;
}

interface Attachment {
  cid: string;
  ipHash: string;
  nickname: string;
  joined: boolean;
}

interface ReportCountRow {
  c: number;
}

/* ------------------------------------------------------------------ */
/*  قوانین و محدودیت‌ها — برای تنظیم دقیق‌تر فقط همین بخش را عوض کن   */
/* ------------------------------------------------------------------ */

const MAX_TEXT = 500;
const MAX_NICK = 20;
const MAX_TITLE = 30;
const MAX_FRAME = 4000;

// تعداد پیام‌هایی که در snapshot اولیه (ورود به اتاق) فرستاده می‌شود
const SNAPSHOT_LIMIT = 100;
// سقف پیام‌های نگهداری‌شده در هر اتاق
const KEEP_MESSAGES = 300;
// عمر پیام‌ها: بعد از ۲۴ ساعت پاک می‌شوند
const MESSAGE_TTL_MS = 24 * 60 * 60_000;
// بعد از این تعداد گزارش، پیام خودکار مخفی می‌شود
const HIDE_AFTER_REPORTS = 3;

// حداکثر ۶ پیام در هر ۱۰ ثانیه برای هر مرورگر (ضد سیل)
const CHAT_CID_WINDOW_MS = 10_000;
const CHAT_CID_LIMIT = 6;
// سقف کلی پیام برای هر IP
const CHAT_IP_WINDOW_MS = 60_000;
const CHAT_IP_LIMIT = 40;

// حداکثر ۱۰ گزارش در هر ۱۰ دقیقه برای هر مرورگر
const REPORT_WINDOW_MS = 10 * 60_000;
const REPORT_LIMIT = 10;
// سقف کلی گزارش برای هر IP
const REPORT_IP_WINDOW_MS = 10 * 60_000;
const REPORT_IP_LIMIT = 30;

// حداکثر ۱۰ اتاق خصوصی در هر ساعت برای هر IP
const CREATE_WINDOW_MS = 60 * 60_000;
const CREATE_LIMIT = 10;

// حداقل فاصله بین دو «در حال نوشتن» از یک مرورگر
const TYPING_MIN_INTERVAL_MS = 1500;

// فیلتر کلمات نامناسب — این لیست را آزادانه کامل کن
const BAD_WORDS = [
  "کسکش",
  "کیر",
  "کص",
  "جنده",
  "حرومزاده",
  "گایید",
  "سکس",
  "پورن",
  "fuck",
  "shit",
  "bitch",
  "asshole",
  "porn",
];

// لینک و آی‌دی تلگرام/اینستاگرام ممنوع است (ضد اسپم و فیشینگ)
const LINK_RE = /(https?:\/\/|www\.|t\.me\/|telegram\.me\/|@[A-Za-z0-9_]{3,})/i;

// کاراکترهای کنترلی + کاراکترهای جهت‌دهی دوطرفه (برای جلوگیری از جعل متن در RTL)
const CONTROL_CHARS_RE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g;

function clean(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  const text = value.replace(CONTROL_CHARS_RE, "").trim();
  return [...text].slice(0, max).join("");
}

function hasBadWord(value: string): boolean {
  const lower = value.toLowerCase();
  return BAD_WORDS.some((word) => lower.includes(word));
}

function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

function send(ws: WebSocket, payload: unknown): void {
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    /* سوکت بسته شده */
  }
}

function sendError(ws: WebSocket, message: string, code?: string): void {
  send(ws, code ? { type: "error", code, message } : { type: "error", message });
}

function rowToMessage(row: MessageRow) {
  return {
    id: row.id,
    cid: row.cid,
    nickname: row.nickname,
    text: row.text,
    createdAt: row.created_at,
  };
}

/* ------------------------------------------------------------------ */
/*  Durable Object: یک اتاق چت (room:<id>) با SQLite داخلی            */
/* ------------------------------------------------------------------ */

export class ChatRoom extends DurableObject<Env> {
  private roomId: string;
  private isPrivate: boolean;
  /** آخرین زمان «در حال نوشتن» هر سوکت (فقط در حافظه؛ با Hibernation پاک می‌شود) */
  private lastTyping = new Map<WebSocket, number>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.roomId = (ctx.id.name ?? "room").replace(/^room:/, "");
    this.isPrivate = isPrivateRoom(this.roomId);

    const sql = this.ctx.storage.sql;
    sql.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        cid TEXT NOT NULL,
        nickname TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        hidden INTEGER NOT NULL DEFAULT 0
      )
    `);
    sql.exec(
      "CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at DESC)",
    );
    sql.exec(`
      CREATE TABLE IF NOT EXISTS reports (
        message_id TEXT NOT NULL,
        cid TEXT NOT NULL,
        PRIMARY KEY (message_id, cid)
      )
    `);
    sql.exec(`
      CREATE TABLE IF NOT EXISTS throttle (
        key TEXT PRIMARY KEY,
        count INTEGER NOT NULL,
        reset_at INTEGER NOT NULL
      )
    `);
    sql.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      )
    `);
  }

  /* ----------------------------- HTTP ----------------------------- */

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // مسیرهای داخلی — فقط Worker می‌تواند با آن‌ها تماس بگیرد (DO از بیرون آدرس‌پذیر نیست)
    if (url.hostname === "do.internal") {
      if (url.pathname === "/count" && request.method === "GET") {
        return json({ online: this.onlineCount() });
      }
      if (url.pathname === "/info" && request.method === "GET") {
        return json({
          exists: this.isPrivate ? this.getMeta("title") !== null : true,
          title: this.displayTitle(),
          private: this.isPrivate,
          online: this.onlineCount(),
        });
      }
      if (url.pathname === "/create" && request.method === "POST") {
        return this.handleCreate(request);
      }
      return json({ error: "Not found" }, 404);
    }

    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return json({ error: "Expected WebSocket upgrade" }, 426);
    }

    // اتاق خصوصی فقط اگر ساخته شده باشد قابل ورود است
    if (this.isPrivate && this.getMeta("title") === null) {
      return json(
        { error: "not_found", message: "این اتاق پیدا نشد یا منقضی شده" },
        404,
      );
    }

    const rawCid = url.searchParams.get("cid") ?? "";
    const cid = /^[A-Za-z0-9_-]{8,64}$/.test(rawCid)
      ? rawCid
      : crypto.randomUUID();
    const ipHash = (url.searchParams.get("ip") ?? "local").slice(0, 32);

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];

    // Hibernation API: اتصال بی‌کار هزینه مدت اجرا ندارد
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      cid,
      ipHash,
      nickname: "",
      joined: false,
    } satisfies Attachment);

    return new Response(null, { status: 101, webSocket: client });
  }

  private async handleCreate(request: Request): Promise<Response> {
    let body: Record<string, unknown> = {};
    try {
      const parsed: unknown = await request.json();
      if (parsed && typeof parsed === "object") {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      return json({ error: "bad_request", message: "درخواست نامعتبر" }, 400);
    }

    if (!this.isPrivate) {
      return json({ error: "bad_request" }, 400);
    }

    const title = clean(body.title, MAX_TITLE + 1);
    if ([...title].length > MAX_TITLE) {
      return json(
        { error: "bad_title", message: `اسم اتاق حداکثر ${MAX_TITLE} کاراکتر` },
        400,
      );
    }
    if (title && (LINK_RE.test(title) || hasBadWord(title))) {
      return json(
        { error: "bad_title", message: "برای اتاق یک اسم مناسب‌تر انتخاب کن" },
        400,
      );
    }

    const ipHash = clean(body.ipHash, 32) || "local";
    if (!this.allow(`create:${ipHash}`, CREATE_LIMIT, CREATE_WINDOW_MS)) {
      return json(
        {
          error: "rate_limited",
          message: "اتاق‌های زیادی ساختی؛ یک ساعت دیگر دوباره امتحان کن ⏳",
        },
        429,
      );
    }

    const finalTitle = title || "اتاق خصوصی";
    this.setMeta("title", finalTitle);
    this.setMeta("created_at", String(Date.now()));
    return json({ ok: true, title: finalTitle }, 201);
  }

  /* ----------------------------- WebSocket ----------------------------- */

  async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    if (typeof message !== "string") return;
    if (message.length > MAX_FRAME) {
      sendError(ws, "پیام خیلی بزرگ است");
      return;
    }

    let data: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(message);
      if (!parsed || typeof parsed !== "object") return;
      data = parsed as Record<string, unknown>;
    } catch {
      return;
    }

    const att = (ws.deserializeAttachment() as Attachment | null) ?? {
      cid: "unknown",
      ipHash: "local",
      nickname: "",
      joined: false,
    };

    if (data.type === "join") {
      this.handleJoin(ws, att, data);
      return;
    }
    if (!att.joined) return;

    switch (data.type) {
      case "chat":
        this.handleChat(ws, att, data);
        break;
      case "typing":
        this.handleTyping(ws, att, data);
        break;
      case "report":
        this.handleReport(ws, att, data);
        break;
      default:
        break;
    }
  }

  async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
  ): Promise<void> {
    try {
      ws.close(code === 1006 ? 1000 : code, reason || "bye");
    } catch {
      /* already closed */
    }
    this.onGone(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, "error");
    } catch {
      /* already closed */
    }
    this.onGone(ws);
  }

  /* ----------------------------- Handlers ----------------------------- */

  private handleJoin(
    ws: WebSocket,
    att: Attachment,
    data: Record<string, unknown>,
  ): void {
    if (att.joined) return;

    const reject = (message: string) => {
      sendError(ws, message, "nickname");
      try {
        ws.close(4002, "nickname");
      } catch {
        /* already closed */
      }
    };

    const nickname = clean(data.nickname, MAX_NICK + 1);
    const len = [...nickname].length;
    if (len < 2) {
      reject("اسم مستعار باید حداقل ۲ کاراکتر باشد");
      return;
    }
    if (len > MAX_NICK) {
      reject(`اسم مستعار حداکثر ${MAX_NICK} کاراکتر`);
      return;
    }
    if (LINK_RE.test(nickname) || hasBadWord(nickname)) {
      reject("این اسم مناسب نیست؛ یکی دیگه انتخاب کن");
      return;
    }

    const lower = nickname.toLowerCase();
    for (const other of this.ctx.getWebSockets()) {
      if (other === ws) continue;
      const otherAtt = other.deserializeAttachment() as Attachment | null;
      if (!otherAtt?.joined) continue;

      // اگر همان مرورگر دوباره وصل شد، اتصال قبلی را جایگزین کن
      if (otherAtt.cid === att.cid) {
        try {
          other.serializeAttachment({ ...otherAtt, joined: false });
          other.close(4001, "replaced");
        } catch {
          /* already closed */
        }
        continue;
      }

      if (otherAtt.nickname.toLowerCase() === lower) {
        reject("این اسم الان توی اتاق هست؛ یکی دیگه انتخاب کن");
        return;
      }
    }

    const next: Attachment = {
      cid: att.cid,
      ipHash: att.ipHash,
      nickname,
      joined: true,
    };
    ws.serializeAttachment(next);

    send(ws, {
      type: "welcome",
      room: this.roomInfo(),
      you: { cid: att.cid, nickname },
      messages: this.snapshot(),
      online: this.onlineCount(),
      members: this.members(),
    });
    this.broadcastPresence();
    this.broadcast(
      { type: "system", kind: "join", nickname },
      ws,
    );
  }

  private handleChat(
    ws: WebSocket,
    att: Attachment,
    data: Record<string, unknown>,
  ): void {
    const text = clean(data.text, MAX_TEXT + 1);
    const len = [...text].length;
    if (len < 1) return;
    if (len > MAX_TEXT) {
      sendError(ws, `حداکثر ${MAX_TEXT} کاراکتر`);
      return;
    }
    if (LINK_RE.test(text)) {
      sendError(ws, "فرستادن لینک و آی‌دی توی چت ممنوعه 🙂");
      return;
    }
    if (hasBadWord(text)) {
      sendError(ws, "این حرف‌ها اینجا جایی نداره 🙃");
      return;
    }

    if (!this.allow(`chat:${att.cid}`, CHAT_CID_LIMIT, CHAT_CID_WINDOW_MS)) {
      sendError(ws, "یه کم آروم‌تر! چند لحظه صبر کن ⏳");
      return;
    }
    if (!this.allow(`chatip:${att.ipHash}`, CHAT_IP_LIMIT, CHAT_IP_WINDOW_MS)) {
      sendError(ws, "پیام‌هات زیاد شد؛ یه دقیقه استراحت کن ⏳");
      return;
    }

    const sql = this.ctx.storage.sql;
    const id = crypto.randomUUID();
    const now = Date.now();
    sql.exec(
      "INSERT INTO messages (id, cid, nickname, text, created_at, hidden) VALUES (?, ?, ?, ?, ?, 0)",
      id,
      att.cid,
      att.nickname,
      text,
      now,
    );

    this.broadcast({
      type: "chat",
      message: {
        id,
        cid: att.cid,
        nickname: att.nickname,
        text,
        createdAt: now,
      },
    });

    this.prune(now);
  }

  private handleTyping(
    ws: WebSocket,
    att: Attachment,
    data: Record<string, unknown>,
  ): void {
    const typing = data.typing === true;
    const now = Date.now();
    const last = this.lastTyping.get(ws) ?? 0;
    if (typing && now - last < TYPING_MIN_INTERVAL_MS) return;
    this.lastTyping.set(ws, now);

    this.broadcast(
      { type: "typing", cid: att.cid, nickname: att.nickname, typing },
      ws,
    );
  }

  private handleReport(
    ws: WebSocket,
    att: Attachment,
    data: Record<string, unknown>,
  ): void {
    const id = typeof data.id === "string" ? data.id : "";
    if (!id) return;

    if (
      !this.allow(`report:${att.cid}`, REPORT_LIMIT, REPORT_WINDOW_MS) ||
      !this.allow(
        `reportip:${att.ipHash}`,
        REPORT_IP_LIMIT,
        REPORT_IP_WINDOW_MS,
      )
    ) {
      sendError(ws, "گزارش‌های زیادی ثبت شد؛ کمی بعد دوباره امتحان کن");
      return;
    }

    const sql = this.ctx.storage.sql;
    const exists = sql
      .exec("SELECT id FROM messages WHERE id = ? AND hidden = 0", id)
      .toArray();
    if (exists.length === 0) return;

    sql.exec(
      "INSERT OR IGNORE INTO reports (message_id, cid) VALUES (?, ?)",
      id,
      att.cid,
    );

    const countRow = sql
      .exec("SELECT COUNT(*) AS c FROM reports WHERE message_id = ?", id)
      .toArray()[0] as unknown as ReportCountRow | undefined;

    if ((countRow?.c ?? 0) >= HIDE_AFTER_REPORTS) {
      sql.exec("UPDATE messages SET hidden = 1 WHERE id = ?", id);
      this.broadcast({ type: "chat:hidden", id });
    }

    send(ws, {
      type: "notice",
      message: "گزارش ثبت شد؛ ممنون که حواست به اتاق هست 🌙",
    });
  }

  /* ----------------------------- Helpers ----------------------------- */

  private roomInfo() {
    if (this.isPrivate) {
      return {
        id: this.roomId,
        title: this.displayTitle(),
        emoji: "🔒",
        tagline: "اتاق خصوصی",
        private: true,
      };
    }
    const room = publicRoom(this.roomId);
    return {
      id: this.roomId,
      title: room?.title ?? "اتاق",
      emoji: room?.emoji ?? "💬",
      tagline: room?.tagline ?? "",
      private: false,
    };
  }

  private displayTitle(): string {
    if (this.isPrivate) return this.getMeta("title") ?? "اتاق خصوصی";
    return publicRoom(this.roomId)?.title ?? "اتاق";
  }

  private getMeta(key: string): string | null {
    const row = this.ctx.storage.sql
      .exec("SELECT value FROM meta WHERE key = ?", key)
      .toArray()[0] as unknown as { value: string } | undefined;
    return row?.value ?? null;
  }

  private setMeta(key: string, value: string): void {
    this.ctx.storage.sql.exec(
      "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      key,
      value,
    );
  }

  private snapshot() {
    const rows = this.ctx.storage.sql
      .exec(
        "SELECT id, cid, nickname, text, created_at, hidden FROM messages WHERE hidden = 0 ORDER BY created_at DESC LIMIT ?",
        SNAPSHOT_LIMIT,
      )
      .toArray() as unknown as MessageRow[];
    return rows.reverse().map(rowToMessage);
  }

  /** پاک‌سازی دوره‌ای: پیام‌های قدیمی، پیام‌های مازاد بر سقف و رکوردهای throttle منقضی */
  private prune(now: number): void {
    const sql = this.ctx.storage.sql;
    sql.exec(
      "DELETE FROM messages WHERE created_at < ? OR hidden = 1",
      now - MESSAGE_TTL_MS,
    );
    sql.exec(
      "DELETE FROM messages WHERE id NOT IN (SELECT id FROM messages ORDER BY created_at DESC LIMIT ?)",
      KEEP_MESSAGES,
    );
    sql.exec(
      "DELETE FROM reports WHERE message_id NOT IN (SELECT id FROM messages)",
    );
    sql.exec("DELETE FROM throttle WHERE reset_at < ?", now - 3_600_000);
  }

  private allow(key: string, limit: number, windowMs: number): boolean {
    const sql = this.ctx.storage.sql;
    const now = Date.now();
    const row = sql
      .exec("SELECT count, reset_at FROM throttle WHERE key = ?", key)
      .toArray()[0] as unknown as
      | { count: number; reset_at: number }
      | undefined;

    if (!row || row.reset_at <= now) {
      sql.exec(
        "INSERT INTO throttle (key, count, reset_at) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = 1, reset_at = excluded.reset_at",
        key,
        now + windowMs,
      );
      return true;
    }
    if (row.count >= limit) return false;
    sql.exec("UPDATE throttle SET count = count + 1 WHERE key = ?", key);
    return true;
  }

  private members(): { cid: string; nickname: string }[] {
    const list: { cid: string; nickname: string }[] = [];
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as Attachment | null;
      if (att?.joined) list.push({ cid: att.cid, nickname: att.nickname });
    }
    return list;
  }

  private onlineCount(): number {
    let count = 0;
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as Attachment | null;
      if (att?.joined) count += 1;
    }
    return count;
  }

  private onGone(ws: WebSocket): void {
    this.lastTyping.delete(ws);
    let att: Attachment | null = null;
    try {
      att = ws.deserializeAttachment() as Attachment | null;
    } catch {
      return;
    }
    if (!att?.joined) return;
    try {
      ws.serializeAttachment({ ...att, joined: false } satisfies Attachment);
    } catch {
      /* سوکت دیگر در دسترس نیست */
    }
    this.broadcast({ type: "system", kind: "leave", nickname: att.nickname });
    this.broadcastPresence();
  }

  private broadcast(payload: unknown, exclude?: WebSocket): void {
    const message = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === exclude) continue;
      const att = ws.deserializeAttachment() as Attachment | null;
      if (!att?.joined) continue;
      try {
        ws.send(message);
      } catch {
        /* سوکت بسته شده */
      }
    }
  }

  private broadcastPresence(): void {
    this.broadcast({
      type: "presence",
      online: this.onlineCount(),
      members: this.members(),
    });
  }
}
