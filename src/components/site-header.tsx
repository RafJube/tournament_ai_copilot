import Link from "next/link";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { getI18n } from "@/lib/i18n/server";

// Reads the language cookie: rendered under <Suspense> in the root layout.
// "My account" redirects to the login page when logged out.
export async function SiteHeader() {
  const { t, locale } = await getI18n();
  return (
    <header className="border-b">
      <nav className="mx-auto flex w-full max-w-2xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 text-sm">
        <Link href="/" className="font-semibold">
          {t.appName}
        </Link>
        <div className="flex items-center gap-3">
          <Link href="/dashboard" className="text-muted-foreground underline-offset-4 hover:underline">
            {t.nav.mySpace}
          </Link>
          <LocaleSwitcher locale={locale} label={t.settings.language} />
          <ThemeToggle toDarkLabel={t.settings.switchToDark} toLightLabel={t.settings.switchToLight} />
        </div>
      </nav>
    </header>
  );
}
