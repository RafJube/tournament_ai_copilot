import Link from "next/link";
import { Suspense } from "react";
import { logout } from "@/app/auth/actions";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/auth/guards";
import { getI18n } from "@/lib/i18n/server";
import { ConfigSection } from "@/components/admin/config-section";
import { SportsSection } from "@/components/admin/sports-section";
import { StatusBadge } from "@/components/tournament/status-badge";
import { groupTournamentRoles } from "@/lib/organizer/roles";
import { createClient } from "@/lib/supabase/server";

const ADMIN_SUBS = ["tournaments", "sports", "config"] as const;

export default function DashboardPage({ searchParams }: PageProps<"/dashboard">) {
  // cookies() (session) and searchParams are runtime data: read them under <Suspense> (Cache Components)
  return (
    <Suspense fallback={null}>
      <DashboardContent searchParams={searchParams} />
    </Suspense>
  );
}

async function DashboardContent({ searchParams }: { searchParams: PageProps<"/dashboard">["searchParams"] }) {
  const { t } = await getI18n();
  const user = await requireUser("/dashboard");
  const query = await searchParams;
  const supabase = await createClient();

  // RLS: a user only sees their own profile, memberships and teams (organizers/admins see more where allowed)
  const [{ data: profile }, { data: memberships }, { data: myTeams }] = await Promise.all([
    supabase.from("profiles").select("display_name, is_platform_admin").eq("id", user.id).maybeSingle(),
    supabase.from("tournament_members").select("role, tournament_id, tournaments(id, name, slug, status)").eq("user_id", user.id),
    supabase.from("teams").select("id, name, status, tournaments(name, slug, status)").eq("manager_id", user.id).order("created_at", { ascending: false }),
  ]);

  // platform admins see every tournament (RLS) and can manage all of them
  const { data: allTournaments } = profile?.is_platform_admin
    ? await supabase.from("tournaments").select("id, name, slug, status").order("starts_at")
    : { data: null };

  const one = <T,>(v: T | T[] | null | undefined): T | undefined => (Array.isArray(v) ? v[0] : (v ?? undefined));
  // every tournament the user belongs to, with the role(s) held there; admins see all tournaments (RLS)
  const mine = groupTournamentRoles(memberships ?? []);
  const rolesById = new Map(mine.map((m) => [m.id, m.roles]));
  const tournaments = allTournaments
    ? allTournaments.map((item) => ({ ...item, roles: rolesById.get(item.id) ?? [] }))
    : mine;

  const isAdmin = profile?.is_platform_admin === true;
  const organized = tournaments.filter((item) => item.roles.includes("organizer"));
  const TABS = isAdmin ? (["teams", "organizations", "admin"] as const) : (["teams", "organizations"] as const);
  type Tab = (typeof TABS)[number];
  const asked = Array.isArray(query.tab) ? query.tab[0] : query.tab;
  // default: the organizer's tournaments, else the teams, else (administrators) the admin tab
  const fallback: Tab = organized.length > 0 ? "organizations" : (myTeams ?? []).length > 0 ? "teams" : isAdmin ? "admin" : "organizations";
  const askedSub = Array.isArray(query.sub) ? query.sub[0] : query.sub;
  const sub = (ADMIN_SUBS as readonly string[]).includes(askedSub ?? "") ? (askedSub as (typeof ADMIN_SUBS)[number]) : "tournaments";
  const tab: Tab = (TABS as readonly string[]).includes(asked ?? "") ? (asked as Tab) : fallback;

  const tournamentCard = (item: (typeof tournaments)[number]) => (
    <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4 shadow-sm">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-display text-xl font-semibold leading-tight">{item.name}</p>
          <StatusBadge status={item.status} />
        </div>
        {item.roles.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {item.roles.map((role) => (
              <span key={role} className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold text-muted-foreground">{t.dashboard.roles[role]}</span>
            ))}
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        {item.status !== "draft" ? (
          <Button size="sm" variant="outline" nativeButton={false} render={<Link href={`/t/${item.slug}`} />}>{t.dashboard.publicPage}</Button>
        ) : null}
        <Button size="sm" nativeButton={false} render={<Link href={`/organizer/${item.id}/teams`} />}>{t.organizer.manageTeams}</Button>
      </div>
    </li>
  );

  return (
    <>
      <header className="border-b-4 border-court bg-navy text-white">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 pt-6">
          <div className="flex items-start justify-between gap-4">
            <div className="flex flex-col gap-1">
              <p className="text-sm font-semibold uppercase tracking-widest text-sun">{t.dashboard.title}</p>
              <h1 className="font-display text-3xl font-extrabold leading-none sm:text-4xl">
                {t.dashboard.hello} {profile?.display_name ?? user.email}
              </h1>
              {isAdmin ? <p className="text-sm text-white/75">{t.dashboard.admin}</p> : null}
            </div>
            <form action={logout}>
              <Button type="submit" variant="outline" className="border-white/40 bg-transparent text-white hover:bg-white/10 hover:text-white">
                {t.auth.logout}
              </Button>
            </form>
          </div>
          <nav aria-label="Sections" className="-mx-1 flex gap-1 overflow-x-auto">
            {TABS.map((key) => (
              <Link
                key={key}
                href={`/dashboard?tab=${key}`}
                scroll={false}
                aria-current={key === tab ? "page" : undefined}
                className={`flex min-h-11 shrink-0 items-center rounded-t-lg px-4 text-base font-semibold transition focus-visible:outline-2 focus-visible:outline-sun ${
                  key === tab ? "bg-background text-foreground" : "text-white/75 hover:bg-white/10 hover:text-white"
                }`}
              >
                {t.dashboard.tabs[key]}
              </Link>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-6">
        {query.registered === "1" ? (
          <p role="status" className="rounded-lg border p-3 text-sm">{t.teams.sent}</p>
        ) : null}

        {tab === "teams" ? (
          <section className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">{t.dashboard.teamsIntro}</p>
            {myTeams && myTeams.length > 0 ? (
              <ul className="flex flex-col gap-3">
                {myTeams.map((team) => {
                  const tournament = one(team.tournaments);
                  return (
                    <li key={team.id} className="flex items-start justify-between gap-3 rounded-xl border bg-card p-4 shadow-sm">
                      <div className="flex flex-col gap-1">
                        <p className="font-display text-xl font-semibold leading-tight">{team.name}</p>
                        {tournament ? (
                          <Link href={`/t/${tournament.slug}`} className="text-sm text-muted-foreground underline-offset-4 hover:underline">
                            {tournament.name}
                          </Link>
                        ) : null}
                      </div>
                      <span className="rounded-full border px-2.5 py-0.5 text-xs font-bold">
                        {t.teams.status[team.status as keyof typeof t.teams.status]}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="flex flex-col items-start gap-3 rounded-xl bg-muted p-6">
                <p className="text-sm text-muted-foreground">{t.teams.noTeams}</p>
                <Button variant="outline" nativeButton={false} render={<Link href="/" />}>{t.dashboard.browse}</Button>
              </div>
            )}
          </section>
        ) : null}

        {tab === "organizations" ? (
          <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-2xl font-bold">{t.dashboard.myTournaments}</h2>
              <Button nativeButton={false} render={<Link href="/organizer/new" />}>{t.dashboard.createTournament}</Button>
            </div>
            {organized.length > 0 ? (
              <ul className="flex flex-col gap-3">{organized.map(tournamentCard)}</ul>
            ) : (
              <p className="rounded-xl bg-muted p-6 text-sm text-muted-foreground">{t.dashboard.noOrganizations}</p>
            )}
          </section>
        ) : null}

        {tab === "admin" && isAdmin ? (
          <>
            <nav aria-label="Sub-sections" className="flex gap-1 border-b">
              {ADMIN_SUBS.map((key) => (
                <Link
                  key={key}
                  href={`/dashboard?tab=admin&sub=${key}`}
                  aria-current={key === sub ? "page" : undefined}
                  className={`-mb-px flex min-h-10 items-center border-b-2 px-4 text-base font-semibold transition ${
                    key === sub ? "border-court text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t.admin.nav[key]}
                </Link>
              ))}
            </nav>
            {sub === "tournaments" ? (
              <section className="flex flex-col gap-3">
                <h2 className="font-display text-2xl font-bold">{t.organizer.allTournaments}</h2>
                <p className="text-sm text-muted-foreground">{t.dashboard.adminIntro}</p>
                <ul className="flex flex-col gap-3">{tournaments.map(tournamentCard)}</ul>
              </section>
            ) : null}
            {sub === "sports" ? <SportsSection query={query} /> : null}
            {sub === "config" ? <ConfigSection query={query} /> : null}
          </>
        ) : null}
      </main>
    </>
  );
}
