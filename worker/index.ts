import { ChatRoom, type Env } from "./chat";
import {
  PUBLIC_ROOMS,
  ROOM_ID_RE,
  isPrivateRoom,
  isPublicRoom,
  publicRoom,
} from "./rooms";

export { ChatRoom };

const MAX_BODY = 2048;
const PRIVATE_ID_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/** هش کوتاه IP برای محدودیت نرخ؛ خود IP جایی ذخیره نمی‌شود */
async function hashIp(request: Request): Promise<string> {
  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`hamsohbat-v1:${ip}`),
  );
  return [...new Uint8Array(digest)]
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
    },
  });
}

/** جلوگیری از درخواست‌های Cross-Site (CSWSH و سوءاستفاده از API) */
function isAllowedOrigin(request: Request, url: URL): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true; // کلاینت‌های غیرمرورگری (مثل تست‌ها) هدر Origin ندارند
  try {
    return new URL(origin).host === url.host;
  } catch {
    return false;
  }
}

function cleanTitle(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(
      /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g,
      "",
    )
    .trim();
}

/** ساخت شناسهٔ تصادفی برای اتاق خصوصی: p- + ۱۶ کاراکتر */
function newPrivateId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let out = "p-";
  for (const b of bytes) out += PRIVATE_ID_ALPHABET[b % PRIVATE_ID_ALPHABET.length];
  return out;
}

function stubFor(env: Env, roomId: string) {
  return env.CHAT.get(env.CHAT.idFromName(`room:${roomId}`));
}

async function onlineOf(env: Env, roomId: string): Promise<number> {
  try {
    const res = await stubFor(env, roomId).fetch("https://do.internal/count");
    if (!res.ok) return 0;
    const data = (await res.json()) as { online?: number };
    return typeof data.online === "number" ? data.online : 0;
  } catch {
    return 0;
  }
}

interface RoomInfo {
  id: string;
  title: string;
  emoji: string;
  tagline: string;
  private: boolean;
  online: number;
}

async function roomInfo(env: Env, roomId: string): Promise<RoomInfo | null> {
  if (isPublicRoom(roomId)) {
    const room = publicRoom(roomId)!;
    return {
      id: roomId,
      title: room.title,
      emoji: room.emoji,
      tagline: room.tagline,
      private: false,
      online: await onlineOf(env, roomId),
    };
  }

  try {
    const res = await stubFor(env, roomId).fetch("https://do.internal/info");
    if (!res.ok) return null;
    const data = (await res.json()) as {
      exists?: boolean;
      title?: string;
      online?: number;
    };
    if (!data.exists) return null;
    return {
      id: roomId,
      title: data.title || "اتاق خصوصی",
      emoji: "🔒",
      tagline: "اتاق خصوصی",
      private: true,
      online: typeof data.online === "number" ? data.online : 0,
    };
  } catch {
    return null;
  }
}

function validRoomId(id: string): boolean {
  return ROOM_ID_RE.test(id) && (isPublicRoom(id) || isPrivateRoom(id));
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      return json({ ok: true });
    }

    /* ------------------------- لیست اتاق‌های عمومی ------------------------- */
    if (url.pathname === "/api/rooms" && request.method === "GET") {
      const rooms = await Promise.all(
        PUBLIC_ROOMS.map(async (room) => ({
          ...room,
          online: await onlineOf(env, room.id),
        })),
      );
      return json({ rooms });
    }

    /* --------------------------- ساخت اتاق خصوصی -------------------------- */
    if (url.pathname === "/api/rooms" && request.method === "POST") {
      if (!isAllowedOrigin(request, url)) {
        return json({ error: "forbidden", message: "Forbidden origin" }, 403);
      }

      const raw = await request.text();
      if (raw.length > MAX_BODY) {
        return json(
          { error: "bad_request", message: "درخواست خیلی بزرگ است" },
          413,
        );
      }

      let body: Record<string, unknown> = {};
      try {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          body = parsed as Record<string, unknown>;
        }
      } catch {
        return json({ error: "bad_request", message: "درخواست نامعتبر" }, 400);
      }

      const title = cleanTitle(body.title);
      const id = newPrivateId();
      let res: Response;
      try {
        res = await stubFor(env, id).fetch("https://do.internal/create", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ title, ipHash: await hashIp(request) }),
        });
      } catch {
        return json(
          { error: "server_error", message: "ساختن اتاق ممکن نشد؛ دوباره امتحان کن" },
          500,
        );
      }

      const data = (await res.json()) as {
        ok?: boolean;
        title?: string;
        error?: string;
        message?: string;
      };
      if (!res.ok || !data.ok) {
        return json(
          {
            error: data.error ?? "server_error",
            message: data.message ?? "ساختن اتاق ممکن نشد؛ دوباره امتحان کن",
          },
          res.ok ? 500 : res.status,
        );
      }
      return json({ id, title: data.title ?? "اتاق خصوصی" }, 201);
    }

    /* ----------------------------- اطلاعات اتاق ---------------------------- */
    if (url.pathname === "/api/room" && request.method === "GET") {
      const id = url.searchParams.get("id") ?? "";
      if (!validRoomId(id)) {
        return json(
          { error: "not_found", message: "این اتاق پیدا نشد یا منقضی شده" },
          404,
        );
      }
      const info = await roomInfo(env, id);
      if (!info) {
        return json(
          { error: "not_found", message: "این اتاق پیدا نشد یا منقضی شده" },
          404,
        );
      }
      return json(info);
    }

    /* ------------------------------- WebSocket ----------------------------- */
    if (url.pathname === "/api/ws") {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
        return json({ error: "Expected WebSocket upgrade" }, 426);
      }
      if (!isAllowedOrigin(request, url)) {
        return json({ error: "Forbidden origin" }, 403);
      }

      const room = url.searchParams.get("room") ?? "";
      if (!validRoomId(room)) {
        return json(
          { error: "not_found", message: "این اتاق پیدا نشد یا منقضی شده" },
          404,
        );
      }

      // اطلاعات لازم را از طریق query به DO می‌رسانیم
      const target = new URL(request.url);
      target.searchParams.set("ip", await hashIp(request));

      return stubFor(env, room).fetch(new Request(target.toString(), request));
    }

    if (url.pathname.startsWith("/api/")) {
      return json({ error: "Not found" }, 404);
    }

    // بقیه مسیرها را Static Assets جواب می‌دهد (اینجا فقط fallback است)
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
