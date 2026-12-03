"use client";

import { useEffect, useTransition } from "react";
import { setLocale } from "@/lib/i18n/actions";
import { LOCALES, LOCALE_NAMES, type Locale } from "@/lib/i18n";

type Props = { locale: Locale; label: string };

export function LocaleSwitcher({ locale, label }: Props) {
  const [pending, startTransition] = useTransition();

  // the root <html lang> is static (the layout cannot read the cookie): keep it in sync here
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  return (
    <select
      aria-label={label}
      title={label}
      value={locale}
      disabled={pending}
      onChange={(event) => {
        const value = event.target.value;
        startTransition(() => setLocale(value));
      }}
      className="h-8 rounded-md border bg-background px-2 text-sm"
    >
      {LOCALES.map((code) => (
        <option key={code} value={code}>
          {LOCALE_NAMES[code]}
        </option>
      ))}
    </select>
  );
}
