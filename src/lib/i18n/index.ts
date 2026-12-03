// Locale basics shared by server and client code (no server-only imports here).
export const LOCALES = ["fr", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "fr";
export const LOCALE_COOKIE = "locale";

// Names are shown in their own language so a user can always find theirs.
export const LOCALE_NAMES: Record<Locale, string> = { fr: "Français", en: "English" };

// BCP 47 tag used for dates (en-GB keeps 24h times, like the venue convention).
export const INTL_TAG: Record<Locale, string> = { fr: "fr-FR", en: "en-GB" };

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

// Picks a locale from an Accept-Language header (first supported language wins).
export function negotiateLocale(acceptLanguage: string | null | undefined): Locale {
  if (!acceptLanguage) return DEFAULT_LOCALE;
  for (const part of acceptLanguage.split(",")) {
    const code = part.trim().split(";")[0].toLowerCase().split("-")[0];
    if (isLocale(code)) return code;
  }
  return DEFAULT_LOCALE;
}
