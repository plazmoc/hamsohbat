const NICK_KEY = "hamsohbat:nick";
const CID_KEY = "hamsohbat:cid";

export const MAX_NICK = 20;

function randomId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/** اسم مستعار در localStorage می‌ماند تا دفعهٔ بعد لازم نباشد دوباره بنویسی */
export function loadNickname(): string {
  try {
    return (localStorage.getItem(NICK_KEY) ?? "").slice(0, 60);
  } catch {
    return "";
  }
}

export function saveNickname(nickname: string): void {
  try {
    localStorage.setItem(NICK_KEY, nickname);
  } catch {
    /* حافظه مرورگر غیرفعال است */
  }
}

/**
 * شناسهٔ این تب — در sessionStorage نگه داشته می‌شود تا هر تب یک کاربر جدا باشد
 * ولی اتصال دوباره در همان تب همان شناسه را داشته باشد.
 */
export function getCid(): string {
  try {
    const existing = sessionStorage.getItem(CID_KEY);
    if (existing && /^[A-Za-z0-9_-]{8,64}$/.test(existing)) return existing;
    const fresh = randomId();
    sessionStorage.setItem(CID_KEY, fresh);
    return fresh;
  } catch {
    return randomId();
  }
}

const PALETTE = [
  "#ffb86b",
  "#8be9c1",
  "#b9a3ff",
  "#ff8fb3",
  "#7cc4ff",
  "#ffd166",
  "#ff8a5c",
  "#9be564",
];

/** رنگ ثابت برای هر شناسه (آواتار و اسم) */
export function colorFor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return PALETTE[hash % PALETTE.length];
}

export function initialOf(name: string): string {
  const trimmed = name.trim();
  return trimmed ? [...trimmed][0] : "؟";
}

/** ارقام فارسی */
export function toFa(value: number): string {
  return value.toLocaleString("fa-IR");
}
