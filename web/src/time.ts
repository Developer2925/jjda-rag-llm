import type { Lang } from "./i18n";

/** A stored time as Japan time, e.g. "16/12/2026, 12:50 JST". The app shows Japan time everywhere. */
export function jst(stamp: string | undefined, lang: Lang): string {
  if (!stamp) return "–";
  const d = new Date(stamp);
  if (Number.isNaN(d.getTime())) return stamp;
  const text = new Intl.DateTimeFormat(lang === "ja" ? "ja-JP" : "en-GB", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
  return `${text} JST`;
}
