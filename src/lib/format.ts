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
