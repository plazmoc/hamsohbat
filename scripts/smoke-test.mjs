/**
 * تست دودی محلی: Worker + Durable Object را روی wrangler dev بررسی می‌کند.
 * اجرا:  node scripts/smoke-test.mjs   (وقتی wrangler dev روی 8787 است)
 */
import http from "node:http";

const BASE = process.env.HAMSOBAT_URL ?? "http://127.0.0.1:8787";
const WS_BASE = BASE.replace(/^http/, "ws");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** درخواست خام HTTP (برای تست هدرهای Upgrade که fetch اجازه نمی‌دهد) */
function rawStatus(url, headers) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { headers }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("upgrade", (res) => {
      resolve(res.statusCode ?? 101);
      res.destroy();
    });
    req.on("error", reject);
    req.end();
  });
}

async function waitForHealth() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return await res.json();
    } catch {
      /* not ready */
    }
    await sleep(500);
  }
  throw new Error("worker did not become healthy");
}

function connect(room, cid) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(
      `${WS_BASE}/api/ws?room=${encodeURIComponent(room)}&cid=${encodeURIComponent(cid)}`,
    );
    const inbox = [];
    const waiters = [];
    let closeResolve;
    const closed = new Promise((res) => {
      closeResolve = res;
    });

    ws.addEventListener("message", (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      inbox.push(msg);
      for (const w of [...waiters]) {
        if (w.match(msg)) {
          waiters.splice(waiters.indexOf(w), 1);
          w.resolve(msg);
        }
      }
    });
    ws.addEventListener("close", (ev) => closeResolve({ code: ev.code, reason: ev.reason }));

    ws.addEventListener("open", () =>
      resolve({
        ws,
        inbox,
        closed,
        send: (obj) => ws.send(JSON.stringify(obj)),
        wait: (match, timeout = 5000) =>
          new Promise((res, rej) => {
            const found = inbox.find(match);
            if (found) return res(found);
            const w = { match, resolve: res };
            waiters.push(w);
            setTimeout(() => {
              const idx = waiters.indexOf(w);
              if (idx >= 0) waiters.splice(idx, 1);
              rej(new Error(`timeout waiting for message: ${match}`));
            }, timeout);
          }),
      }),
    );
    ws.addEventListener("error", () => reject(new Error("ws error")));
  });
}

async function join(room, cid, nickname) {
  const c = await connect(room, cid);
  c.send({ type: "join", nickname });
  const welcome = await c.wait((m) => m.type === "welcome");
  return { c, welcome };
}

function assert(cond, label) {
  if (!cond) throw new Error(`ASSERT FAILED: ${label}`);
  console.log(`  ✓ ${label}`);
}

const health = await waitForHealth();
console.log("health:", health);

/* ----------------------------- استاتیک و امنیت ----------------------------- */
const home = await fetch(`${BASE}/`);
const html = await home.text();
assert(home.ok && html.includes("هم‌صحبت"), "صفحه اصلی از Static Assets سرو شد");
assert(
  /script-src 'self'/.test(home.headers.get("content-security-policy") ?? ""),
  "هدرهای امنیتی (CSP) روی صفحه اصلی اعمال شد",
);

/* ------------------------------ اتاق‌های عمومی ----------------------------- */
const roomsRes = await fetch(`${BASE}/api/rooms`);
const roomsData = await roomsRes.json();
assert(
  roomsRes.ok && Array.isArray(roomsData.rooms) && roomsData.rooms.length >= 4,
  "لیست اتاق‌های عمومی برگشت",
);
assert(
  roomsData.rooms.every((r) => typeof r.online === "number"),
  "تعداد آنلاین هر اتاق برگشت",
);

const nightInfo = await (await fetch(`${BASE}/api/room?id=night`)).json();
assert(nightInfo.id === "night" && nightInfo.private === false, "اطلاعات اتاق عمومی برگشت");

assert((await fetch(`${BASE}/api/room?id=p-0000000000000000`)).status === 404, "اتاق خصوصی ناموجود ۴۰۴ داد");
assert((await fetch(`${BASE}/api/room?id=../etc`)).status === 404, "شناسه نامعتبر رد شد");
assert((await fetch(`${BASE}/api/nope`)).status === 404, "مسیر API ناشناخته ۴۰۴ داد");

assert(
  (await fetch(`${BASE}/api/ws?room=night&cid=smoke-x-000001`)).status === 426,
  "درخواست بدون Upgrade رد شد (426)",
);

const evilWs = await rawStatus(`${BASE}/api/ws?room=night&cid=evil-origin-0001`, {
  Connection: "Upgrade",
  Upgrade: "websocket",
  Origin: "https://evil.example",
  "Sec-WebSocket-Version": "13",
  "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
});
assert(evilWs === 403, "WebSocket از دامنه بیگانه رد شد (403)");

const evilPost = await fetch(`${BASE}/api/rooms`, {
  method: "POST",
  headers: { "content-type": "application/json", Origin: "https://evil.example" },
  body: JSON.stringify({ title: "x" }),
});
assert(evilPost.status === 403, "ساخت اتاق از دامنه بیگانه رد شد (403)");

const badRoomWs = await rawStatus(`${BASE}/api/ws?room=p-zzzzzzzzzzzzzzzz&cid=smoke-x-000002`, {
  Connection: "Upgrade",
  Upgrade: "websocket",
  "Sec-WebSocket-Version": "13",
  "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
});
assert(badRoomWs === 404, "WebSocket به اتاق خصوصی ناموجود ۴۰۴ گرفت");

/* ---------------------------------- ورود ---------------------------------- */
const cidA = "smoke-alpha-0001";
const cidB = "smoke-beta-0002";
const a = await connect("night", cidA);
a.send({ type: "join", nickname: "آلفا" });
const welcomeA = await a.wait((m) => m.type === "welcome");
assert(
  welcomeA.room.id === "night" && welcomeA.you.cid === cidA && welcomeA.you.nickname === "آلفا",
  "ورود به اتاق عمومی و دریافت welcome",
);
assert(Array.isArray(welcomeA.messages), "تاریخچه پیام‌ها در welcome برگشت");

const b = await connect("night", cidB);
b.send({ type: "join", nickname: "بتا" });
const welcomeB = await b.wait((m) => m.type === "welcome");
assert(welcomeB.members.length === 2, "لیست اعضای آنلاین دو نفر را نشان داد");
await a.wait((m) => m.type === "presence" && m.online === 2);
assert(true, "حضور آنلاین (presence) برای نفر اول broadcast شد");
await a.wait((m) => m.type === "system" && m.kind === "join" && m.nickname === "بتا");
assert(true, "اعلان ورود عضو جدید broadcast شد");

/* ---------------------------- اعتبارسنجی اسم مستعار --------------------------- */
const dup = await connect("night", "smoke-dup-0003");
dup.send({ type: "join", nickname: "بتا" });
const dupErr = await dup.wait((m) => m.type === "error" && m.code === "nickname");
assert(/توی اتاق/.test(dupErr.message), "اسم تکراری رد شد");
assert((await dup.closed).code === 4002, "اتصال اسم تکراری با کد ۴۰۰۲ بسته شد");

const shortNick = await connect("night", "smoke-badnick-0004");
shortNick.send({ type: "join", nickname: "x" });
const shortErr = await shortNick.wait((m) => m.type === "error" && m.code === "nickname");
assert(/حداقل/.test(shortErr.message), "اسم کوتاه رد شد");
assert((await shortNick.closed).code === 4002, "اتصال اسم کوتاه بسته شد");

const rudeNick = await connect("night", "smoke-badnick-0005");
rudeNick.send({ type: "join", nickname: "fuck" });
await rudeNick.wait((m) => m.type === "error" && m.code === "nickname");
assert((await rudeNick.closed).code === 4002, "اسم مستعار نامناسب رد شد");

/* ---------------------------------- چت ----------------------------------- */
const marker = `سلام بچه‌ها ${Date.now()}`;
a.send({ type: "chat", text: marker });
const got = await b.wait((m) => m.type === "chat" && m.message?.text === marker);
assert(got.message.cid === cidA && got.message.nickname === "آلفا", "پیام چت ذخیره و برای بقیه broadcast شد");
const messageId = got.message.id;
await a.wait((m) => m.type === "chat" && m.message?.id === messageId);
assert(true, "پیام برای خود فرستنده هم برگشت");

b.send({ type: "typing", typing: true });
const typingOn = await a.wait((m) => m.type === "typing" && m.typing === true && m.cid === cidB);
assert(typingOn.nickname === "بتا", "اعلان «در حال نوشتن» broadcast شد");
b.send({ type: "typing", typing: false });
await a.wait((m) => m.type === "typing" && m.typing === false && m.cid === cidB);
assert(true, "پایان «در حال نوشتن» broadcast شد");

a.send({ type: "chat", text: "بیا https://spam.example" });
await a.wait((m) => m.type === "error" && /لینک/.test(m.message));
assert(true, "لینک در چت رد شد");

a.send({ type: "chat", text: "fuck this" });
await a.wait((m) => m.type === "error" && /جایی نداره/.test(m.message));
assert(true, "کلمه نامناسب در چت رد شد");

a.send({ type: "chat", text: "x".repeat(4500) });
await a.wait((m) => m.type === "error" && /بزرگ/.test(m.message));
assert(true, "فریم بزرگ‌تر از ۴۰۰۰ کاراکتر رد شد");

/* ------------------------------ گزارش و حذف پیام ----------------------------- */
const reports = [];
for (const cid of ["smoke-gamma-0003", "smoke-delta-0004", "smoke-eps-0005"]) {
  const joined = await join("night", cid, `کاربر-${cid.slice(-4)}`);
  reports.push(joined.c);
}
reports[0].send({ type: "report", id: messageId });
await reports[0].wait((m) => m.type === "notice");
reports[1].send({ type: "report", id: messageId });
await sleep(200);
reports[2].send({ type: "report", id: messageId });
await a.wait((m) => m.type === "chat:hidden" && m.id === messageId);
assert(true, "پیام بعد از ۳ گزارش مخفی شد");

for (const c of [a, b, ...reports]) c.ws.close();
await sleep(250);

/* --------------------------- ماندگاری و snapshot --------------------------- */
const z = await join("night", "smoke-zeta-0006", "زتا");
assert(!z.welcome.messages.some((m) => m.id === messageId), "پیام گزارش‌شده در snapshot بعدی نیست");

const persist = `پیام ماندگار ${Date.now()}`;
z.c.send({ type: "chat", text: persist });
await z.c.wait((m) => m.type === "chat" && m.message?.text === persist);
z.c.ws.close();
await sleep(200);

const eta = await join("night", "smoke-eta-0007", "اتا");
assert(eta.welcome.messages.some((m) => m.text === persist), "پیام در تاریخچه اتاق ماند");

/* ------------------------- جایگزینی اتصال با همان شناسه ------------------------ */
const eta2 = await connect("night", "smoke-eta-0007");
eta2.send({ type: "join", nickname: "اتا" });
const welcomeEta2 = await eta2.wait((m) => m.type === "welcome");
const oldClosed = await eta.c.closed;
assert(oldClosed.code === 4001, "اتصال قبلی همان شناسه با کد ۴۰۰۱ جایگزین شد");
assert(
  welcomeEta2.members.filter((m) => m.cid === "smoke-eta-0007").length === 1,
  "عضو تکراری در لیست اعضا نیست",
);
eta2.ws.close();
await sleep(200);

/* ------------------------------ اتاق خصوصی ------------------------------- */
const created = await fetch(`${BASE}/api/rooms`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ title: "اتاق تست" }),
});
const createdData = await created.json();
assert(
  created.status === 201 && /^p-[a-z0-9]{16}$/.test(createdData.id ?? ""),
  "اتاق خصوصی با شناسه تصادفی ساخته شد",
);

const privInfo = await (await fetch(`${BASE}/api/room?id=${createdData.id}`)).json();
assert(privInfo.private === true && privInfo.title === "اتاق تست", "اطلاعات اتاق خصوصی برگشت");

const p = await join(createdData.id, "smoke-priv-0001", "خصوصی");
assert(
  p.welcome.room.title === "اتاق تست" && p.welcome.room.private === true,
  "ورود به اتاق خصوصی با عنوان درست",
);
assert(p.welcome.messages.length === 0, "اتاق خصوصی جدید خالی است");
const pmsg = `راز ${Date.now()}`;
p.c.send({ type: "chat", text: pmsg });
await p.c.wait((m) => m.type === "chat" && m.message?.text === pmsg);
assert(true, "پیام در اتاق خصوصی broadcast شد");
p.c.ws.close();

const badTitle = await fetch(`${BASE}/api/rooms`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ title: "https://evil.example" }),
});
assert(badTitle.status === 400, "عنوان نامناسب برای اتاق خصوصی رد شد");

/* ------------------------------ محدودیت نرخ پیام ----------------------------- */
const rl = await join("study", "smoke-rate-0001", "پرچت");
for (let i = 0; i < 8; i++) rl.c.send({ type: "chat", text: `پیام شماره ${i} ${Date.now()}` });
const rlErr = await rl.c.wait((m) => m.type === "error" && /آروم‌تر|زیاد/.test(m.message));
assert(!!rlErr, "محدودیت نرخ پیام (ضد سیل) اعمال شد");
rl.c.ws.close();
await sleep(200);

const roomsAfter = await (await fetch(`${BASE}/api/rooms`)).json();
assert(
  roomsAfter.rooms.every((r) => typeof r.online === "number"),
  "لیست اتاق‌ها بعد از تست هم سالم است",
);

console.log("\nهمه تست‌ها پاس شد ✅");
