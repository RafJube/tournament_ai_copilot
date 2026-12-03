import "server-only";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { en } from "./en";
import { fr, type Messages } from "./fr";
import { isLocale, LOCALE_COOKIE, negotiateLocale, type Locale } from "./index";

const MESSAGES: Record<Locale, Messages> = { fr, en };

// Cookie first (explicit choice), then the browser language, then French.
// Reads request data: must be called under <Suspense> (Cache Components); the root layout provides one.
export const getLocale = cache(async (): Promise<Locale> => {
  const stored = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(stored)) return stored;
  return negotiateLocale((await headers()).get("accept-language"));
});

export async function getI18n(): Promise<{ t: Messages; locale: Locale }> {
  const locale = await getLocale();
  return { t: MESSAGES[locale], locale };
}
