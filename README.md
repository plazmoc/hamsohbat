# هم‌صحبت 💬

اتاق‌های گپ شبانه و زنده برای دانشجوها — بدون ثبت‌نام، با اتاق‌های عمومی موضوعی و اتاق‌های خصوصی لینک‌دار.

- ظاهر شبانه و فارسی/RTL (هم‌خانوادهٔ «نوار»)
- چت زنده با WebSocket روی **Durable Object** (بدون D1، بدون R2، بدون KV)
- اتاق‌های عمومی ثابت + ساخت اتاق خصوصی با لینک تصادفی
- نمایش «در حال نوشتن»، لیست اعضای آنلاین، پیام‌های سیستمی ورود/خروج
- گزارش پیام (بعد از ۳ گزارش، پیام خودکار حذف می‌شود)
- محدودیت نرخ، فیلتر کلمات نامناسب و لینک، ضد اسپم

---

## معماری

```
مرورگر ──► Worker (worker/index.ts)
             ├── /api/*  ──► API و WebSocket
             │                └── Durable Object  «ChatRoom»  (به ازای هر اتاق: room:<id>)
             │                      └── SQLite داخلی DO: پیام‌ها، گزارش‌ها، محدودیت نرخ، متادیتا
             └── بقیه مسیرها ──► Static Assets (خروجی Vite در dist/)
```

- **یک Worker، یک کلاس Durable Object** (`ChatRoom`) با ذخیره‌سازی SQLite و **WebSocket Hibernation**؛ اتصال‌های بی‌کار هزینهٔ مدت اجرا ندارند.
- هر اتاق یک DO مستقل است: `room:night`، `room:study`، … برای اتاق‌های عمومی و `room:p-xxxxxxxxxxxxxxxx` برای اتاق‌های خصوصی.
- اتاق‌های عمومی در `worker/rooms.ts` تعریف شده‌اند.
- اتاق خصوصی با `POST /api/rooms` ساخته می‌شود؛ شناسه‌اش ۱۶ کاراکتر تصادفی (حدود ۷۹ بیت آنتروپی) است و فقط کسی که لینک/کد را دارد می‌تواند وارد شود.
- تاریخچه: هر اتاق حداکثر **۱۰۰ پیام آخر** را در snapshot ورود می‌فرستد؛ پیام‌ها تا **۲۴ ساعت** و حداکثر **۳۰۰ پیام آخر** هر اتاق نگه داشته می‌شوند.

### پروتکل WebSocket (خلاصه)

| کلاینت → سرور | توضیح |
| --- | --- |
| `{type:"join", nickname}` | اولین پیام بعد از اتصال؛ اعتبارسنجی اسم و ارسال `welcome` |
| `{type:"chat", text}` | ارسال پیام (حداکثر ۵۰۰ کاراکتر) |
| `{type:"typing", typing}` | اعلام «در حال نوشتن» (حداکثر یک بار در ۱٫۵ ثانیه) |
| `{type:"report", id}` | گزارش پیام |

| سرور → کلاینت | توضیح |
| --- | --- |
| `welcome` | اطلاعات اتاق، ۱۰۰ پیام آخر، اعضا، آنلاین |
| `chat` | پیام جدید (ذخیره و broadcast برای همه) |
| `system` | ورود/خروج عضو |
| `presence` | تعداد آنلاین + لیست اعضا |
| `typing` | «در حال نوشتن» بقیه |
| `chat:hidden` | حذف پیام بعد از ۳ گزارش |
| `notice` / `error` | پیام‌های اطلاع‌رسانی و خطا |

کدهای بستن سوکت: `4001` = اتصال با همین شناسه در جای دیگر باز شده، `4002` = اسم مستعار رد شد.

### API

| مسیر | توضیح |
| --- | --- |
| `GET /api/health` | سلامت سرویس |
| `GET /api/rooms` | لیست اتاق‌های عمومی + تعداد آنلاین |
| `POST /api/rooms` | ساخت اتاق خصوصی با بدنهٔ `{ "title": "اختیاری" }` |
| `GET /api/room?id=<id>` | اطلاعات یک اتاق (عمومی یا خصوصی) یا ۴۰۴ |
| `GET /api/ws?room=<id>&cid=<شناسه>` | ارتقای اتصال به WebSocket |

---

## امنیت و محدودیت‌ها

- **بدون ذخیرهٔ IP خام**: برای محدودیت نرخ فقط هش کوتاه SHA-256 از IP در DO ذخیره می‌شود.
- **بررسی Origin** برای WebSocket و درخواست‌های POST (جلوگیری از Cross-Site WebSocket Hijacking و سوءاستفاده از API).
- **پاک‌سازی ورودی‌ها**: حذف کاراکترهای کنترلی و جهت‌دهی دوطرفه (ضد جعل متن در RTL)، اعتبارسنجی طول و نوع همهٔ فیلدها.
- **فیلتر محتوا**: کلمات نامناسب (روی پیام و اسم مستعار)، لینک و آی‌دی‌های تلگرام/اینستاگرام در چت و اسم اتاق ممنوع است.
- **هدرهای امنیتی** در `public/_headers`: CSP سخت‌گیرانه، `X-Frame-Options: DENY`، `nosniff`، `Referrer-Policy`، `Permissions-Policy`، `COOP`.
- **رندر امن**: همهٔ متن‌ها به‌صورت متن ساده در React رندر می‌شوند (بدون `innerHTML`).
- **سقف‌ها** (در بالای `worker/chat.ts`):

| مورد | محدودیت |
| --- | --- |
| طول پیام | ۵۰۰ کاراکتر |
| طول اسم مستعار | ۲ تا ۲۰ کاراکتر (یکتا در هر اتاق) |
| طول اسم اتاق خصوصی | ۳۰ کاراکتر |
| اندازهٔ هر فریم WebSocket | ۴۰۰۰ کاراکتر |
| ارسال پیام | ۶ پیام در ۱۰ ثانیه برای هر مرورگر · ۴۰ پیام در دقیقه برای هر IP |
| گزارش | ۱۰ در ۱۰ دقیقه برای هر مرورگر · ۳۰ در ۱۰ دقیقه برای هر IP |
| ساخت اتاق خصوصی | ۱۰ اتاق در ساعت برای هر IP |
| حذف خودکار پیام | بعد از ۳ گزارش کاربران مختلف |
| نگهداری پیام | ۲۴ ساعت · حداکثر ۳۰۰ پیام در هر اتاق |

لیست کلمات نامناسب (`BAD_WORDS`) و همهٔ اعداد بالا در ابتدای `worker/chat.ts` قابل تغییرند.

---

## ساختار پروژه

```
hamsohbat/
├── index.html
├── package.json / package-lock.json
├── vite.config.ts
├── tsconfig.json / tsconfig.worker.json
├── wrangler.jsonc              تنظیمات Worker، Static Assets و Durable Object
├── public/
│   ├── _headers                هدرهای امنیتی
│   └── favicon.svg
├── worker/
│   ├── index.ts                ورودی Worker: API، WebSocket، بررسی Origin
│   ├── chat.ts                 Durable Object اتاق چت (ChatRoom)
│   └── rooms.ts                لیست اتاق‌های عمومی
├── scripts/
│   └── smoke-test.mjs          تست دودی بک‌اند (۴۰+ بررسی)
└── src/
    ├── main.tsx / App.tsx      مسیریابی هش (#/ و #/r/<id>)
    ├── styles.css
    ├── lib/
    │   ├── identity.ts         اسم مستعار، شناسهٔ تب، رنگ کاربر
    │   ├── time.ts             ساعت و تاریخ به وقت تهران
    │   └── useChat.ts          هوک WebSocket (اتصال مجدد، پیام‌ها، اعضا، تایپ)
    └── components/
        ├── Lobby.tsx           صفحهٔ اصلی: اتاق‌های عمومی، ساخت/ورود اتاق خصوصی
        ├── ChatRoom.tsx        صفحهٔ چت: پیام‌ها، اعضا، composer، وضعیت‌ها
        └── MessageRow.tsx      حباب هر پیام
```

---

## اجرای محلی

نیاز: Node.js 20 یا جدیدتر.

```bash
npm install
npm run preview      # build + اجرای Worker روی http://127.0.0.1:8787
```

برای توسعهٔ فرانت با hot reload (در دو ترمینال):

```bash
npm run dev:worker   # Worker روی 8787
npm run dev          # Vite روی 5173 (پروکسی /api به 8787)
```

بررسی‌ها:

```bash
npm run typecheck    # تایپ‌چک فرانت و Worker
npm run build        # بیلد فرانت در dist/
npm run smoke        # تست دودی بک‌اند (وقتی Worker روی 8787 در حال اجراست)
```

---

## استقرار روی پلن رایگان کلادفلر (بدون خط فرمان)

این پروژه فقط به **Static Assets + Worker + Durable Object با SQLite** نیاز دارد؛ هیچ D1/R2/KV یا سرویس پولی لازم نیست.

### ۱) آپلود روی GitHub

1. در GitHub یک مخزن **Private** جدید بساز (مثلاً `hamsohbat`).
2. در صفحهٔ مخزن روی **uploading an existing file** بزن و **محتویات** پوشهٔ `hamsohbat` را (نه خود پوشه را) بکش و رها کن؛ همهٔ پوشه‌ها و فایل‌ها (از جمله `worker/`، `src/`، `public/`، `scripts/`، `package-lock.json`) آپلود می‌شوند.
3. **Commit changes** را بزن. (فایل‌های `node_modules`، `dist` و `.wrangler` نباید آپلود شوند؛ در `.gitignore` هستند.)

### ۲) اتصال به Cloudflare Workers Builds

1. در داشبورد کلادفلر برو به **Workers & Pages** → **Create** → **Workers** → **Connect to Git** (یا **Import a repository**).
2. اگر بار اول است، **GitHub App** کلادفلر را به مخزن Private دسترسی بده.
3. مخزن `hamsohbat` را انتخاب کن.
4. تنظیمات ساخت را دقیقاً این‌طور بگذار:
   - **Project name:** `hamsohbat` — باید دقیقاً با `"name": "hamsohbat"` در `wrangler.jsonc` یکی باشد. اگر این اسم در حساب/دامنه‌ات گرفته شده، یک اسم دیگر (مثلاً `hamsohbat-app`) بگذار و **همان را در `wrangler.jsonc` هم عوض کن**.
   - **Build command:** `npm run build`
   - **Deploy command:** `npx wrangler deploy` ← (نه `npm run build`!)
   - **Root directory:** خالی
5. **Save and Deploy** را بزن.

در لاگ موفق باید این خط‌ها را ببینی:

```
Executing user deploy command: npx wrangler deploy
...
env.CHAT (ChatRoom)    Durable Object
env.ASSETS             Assets
Uploaded hamsohbat
Deployed hamsohbat triggers
```

سپس سایت روی این آدرس بالا می‌آید:

```
https://hamsohbat.<ساب‌دامین>.workers.dev
```

> نکته: Workers Builds با هر push روی شاخهٔ اصلی دوباره build و deploy می‌کند. تنظیمات Preview Builds، Routes و Cloudflare Access ربطی به دیپلوی اصلی ندارند و پیش‌فرض‌شان مناسب است.

### استقرار با CLI (اختیاری)

اگر wrangler را نصب و لاگین کرده باشی:

```bash
npm run deploy
```

---

## شخصی‌سازی سریع

| می‌خواهی چه کنی؟ | کجا را عوض کن |
| --- | --- |
| اتاق عمومی اضافه/کم کنی | `worker/rooms.ts` → `PUBLIC_ROOMS` |
| کلمات نامناسب را کامل کنی | `worker/chat.ts` → `BAD_WORDS` |
| سقف‌ها و محدودیت‌ها را عوض کنی | بالای `worker/chat.ts` (بخش «قوانین و محدودیت‌ها») |
| رنگ‌ها و ظاهر را عوض کنی | `src/styles.css` → متغیرهای `:root` |
| متن‌ها و برچسب‌ها را عوض کنی | `src/components/Lobby.tsx` و `src/components/ChatRoom.tsx` |
