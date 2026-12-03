"use server";

import { cookies } from "next/headers";
import { isLocale, LOCALE_COOKIE } from "./index";

// Stores the language choice. Unknown values are ignored (never trust client input).
export async function setLocale(value: string) {
  if (!isLocale(value)) return;
  (await cookies()).set(LOCALE_COOKIE, value, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
  });
}
