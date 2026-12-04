import { INTL_TAG, type Locale } from "@/lib/i18n";

// Display helpers. The POC assumes a single venue time zone (no timezone column yet).
export const DISPLAY_TIME_ZONE = "Europe/Paris";

export const formatTime = (iso: string | Date, locale: Locale = "fr") =>
  new Intl.DateTimeFormat(INTL_TAG[locale], { hour: "2-digit", minute: "2-digit", timeZone: DISPLAY_TIME_ZONE }).format(new Date(iso));

export const formatDate = (iso: string | Date, locale: Locale = "fr") =>
  new Intl.DateTimeFormat(INTL_TAG[locale], {
    weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: DISPLAY_TIME_ZONE,
  }).format(new Date(iso));

export const formatTimeRange = (start: string | Date, end: string | Date, locale: Locale = "fr") =>
  `${formatTime(start, locale)} – ${formatTime(end, locale)}`;

// short date for compact cards: "jeu. 3 déc."
export const formatShortDate = (iso: string | Date, locale: Locale = "fr") =>
  new Intl.DateTimeFormat(INTL_TAG[locale], { weekday: "short", day: "numeric", month: "short", timeZone: DISPLAY_TIME_ZONE }).format(new Date(iso));

// "1er" / "2e" in French, "1st" / "2nd" / "3rd" / "4th" in English: where a team comes from ("1er Poule A").
export function ordinal(n: number, locale: "fr" | "en"): string {
  if (locale === "fr") return n === 1 ? "1er" : `${n}e`;
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  return `${n}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
}
