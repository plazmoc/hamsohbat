/** اتاق‌های عمومی ثابت — برای اضافه/کم کردن اتاق فقط همین لیست را عوض کن */
export interface PublicRoom {
  id: string;
  title: string;
  emoji: string;
  tagline: string;
  accent: string;
}

export const PUBLIC_ROOMS: PublicRoom[] = [
  {
    id: "night",
    title: "گپ شبانه",
    emoji: "🌙",
    tagline: "هر چی دلت می‌خواد بگو؛ از روزت تا فیلم دیشب",
    accent: "#ffb86b",
  },
  {
    id: "uni",
    title: "دانشگاه و خوابگاه",
    emoji: "🎓",
    tagline: "کلاس، استاد، امتحان و ماجراهای خوابگاه",
    accent: "#b9a3ff",
  },
  {
    id: "study",
    title: "میز درس",
    emoji: "📚",
    tagline: "برای شب‌های امتحان؛ سؤال بپرس و انگیزه بگیر",
    accent: "#8be9c1",
  },
  {
    id: "music",
    title: "موسیقی و فیلم",
    emoji: "🎧",
    tagline: "آهنگ‌های این روزهات و فیلم‌هایی که دیدی",
    accent: "#ff8fb3",
  },
  {
    id: "games",
    title: "بازی و سرگرمی",
    emoji: "🎮",
    tagline: "بازی، فوتبال، سریال و هر چی حال آدم رو خوب می‌کنه",
    accent: "#ff8a5c",
  },
];

const PUBLIC_IDS = new Set(PUBLIC_ROOMS.map((r) => r.id));

/** شناسهٔ اتاق خصوصی: p- + ۱۶ کاراکتر تصادفی (حدود ۷۹ بیت آنتروپی) */
export const PRIVATE_ID_RE = /^p-[a-z0-9]{16}$/;

/** شناسهٔ معتبر برای پارامترهای ورودی */
export const ROOM_ID_RE = /^[a-z0-9-]{2,40}$/;

export function isPublicRoom(id: string): boolean {
  return PUBLIC_IDS.has(id);
}

export function isPrivateRoom(id: string): boolean {
  return PRIVATE_ID_RE.test(id);
}

export function publicRoom(id: string): PublicRoom | undefined {
  return PUBLIC_ROOMS.find((r) => r.id === id);
}
