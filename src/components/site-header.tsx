import Link from "next/link";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { getI18n } from "@/lib/i18n/server";
import { summarizeFunctions, type UserFunction } from "@/lib/organizer/roles";
import { loadPlatformSettings } from "@/lib/platform/settings";
import { createClient } from "@/lib/supabase/server";

// Who is signed in, for display only (access control never relies on the header: pages, actions and RLS re-check).
// getClaims() verifies the session token locally, without a network call to the Auth server on every page.
async function loadSignedInUser() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) return null;
  const [{ data: profile }, { data: memberships }] = await Promise.all([
    supabase.from("profiles").select("display_name, is_platform_admin").eq("id", userId).maybeSingle(),
    supabase.from("tournament_members").select("role").eq("user_id", userId),
  ]);
  const email = typeof data?.claims?.email === "string" ? data.claims.email : "";
  return {
    name: profile?.display_name?.trim() || email,
    functions: summarizeFunctions({ isAdmin: profile?.is_platform_admin === true, roles: (memberships ?? []).map((m) => m.role) }),
  };
}

// Reads the language cookie and the session: rendered under <Suspense> in the root layout.
// "My account" redirects to the login page when logged out.
export async function SiteHeader() {
  const { t, locale } = await getI18n();
  const user = await loadSignedInUser();
  const { logoVersion } = await loadPlatformSettings(); // the logo set in Admin > Config (default: public/logo.svg)
  const label = (f: UserFunction) => (f === "admin" ? t.nav.admin : t.dashboard.roles[f]);
  const functions = user?.functions.map(label).join(" · ") ?? "";

  return (
    <header className="border-b-4 border-court bg-card">
      <nav className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 text-sm">
        <Link href="/" className="flex items-center gap-2.5 font-display text-xl font-bold uppercase tracking-wide text-primary">
          {/* eslint-disable-next-line @next/next/no-img-element -- a small logo, possibly an SVG */}
          <img src={logoVersion > 0 ? `/logo?v=${logoVersion}` : "/logo.svg"} alt="" width={36} height={36} className="size-9 shrink-0 rounded-md object-contain" />
          {t.appName}
        </Link>
        <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
          {user && user.name ? (
            <div className="flex min-w-0 max-w-[16rem] flex-col leading-tight" title={`${t.nav.signedInAs} ${user.name}${functions ? ` — ${functions}` : ""}`}>
              <span className="truncate font-medium">{user.name}</span>
              {functions ? <span className="truncate text-xs text-muted-foreground">{functions}</span> : null}
            </div>
          ) : null}
          {user ? (
            <Link href="/dashboard" className="text-muted-foreground underline-offset-4 hover:underline">
              {t.nav.mySpace}
            </Link>
          ) : (
            <Link href="/login" className="rounded-lg bg-primary px-3 py-1.5 font-semibold text-primary-foreground hover:opacity-90">
              {t.auth.login}
            </Link>
          )}
          <LocaleSwitcher locale={locale} label={t.settings.language} />
          <ThemeToggle toDarkLabel={t.settings.switchToDark} toLightLabel={t.settings.switchToLight} />
        </div>
      </nav>
    </header>
  );
}
