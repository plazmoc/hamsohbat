const TIME_ZONE = "Asia/Tehran";
const DAY_MS = 86_400_000;

const timeFmt = new Intl.DateTimeFormat("fa-IR", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
});

const dayFmt = new Intl.DateTimeFormat("fa-IR", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "long",
  day: "numeric",
});

const dayKeyFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** ساعت پیام به وقت تهران */
export function formatTime(ts: number): string {
  return timeFmt.format(new Date(ts));
}

/** کلید روز به وقت تهران (YYYY-MM-DD) */
export function tehranDayKey(ts: number): string {
  return dayKeyFmt.format(new Date(ts));
}

/** برچسب روز: امروز / دیروز / تاریخ کامل */
export function dayLabel(ts: number, now = Date.now()): string {
  const key = tehranDayKey(ts);
  if (key === tehranDayKey(now)) return "امروز";
  if (key === tehranDayKey(now - DAY_MS)) return "دیروز";
  return dayFmt.format(new Date(ts));
}
