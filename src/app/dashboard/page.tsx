import Link from "next/link";
import { Suspense } from "react";
import { logout } from "@/app/auth/actions";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/auth/guards";
import { getI18n } from "@/lib/i18n/server";
import { createClient } from "@/lib/supabase/server";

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
    supabase.from("tournament_members").select("role, tournament_id, tournaments(id, name, slug)").eq("user_id", user.id),
    supabase.from("teams").select("id, name, status, tournaments(name, slug)").eq("manager_id", user.id).order("created_at", { ascending: false }),
  ]);

  // platform admins see every tournament (RLS) and can manage all of them
  const { data: allTournaments } = profile?.is_platform_admin
    ? await supabase.from("tournaments").select("id, name, slug").order("starts_at")
    : { data: null };

  const one = <T,>(v: T | T[] | null | undefined): T | undefined => (Array.isArray(v) ? v[0] : (v ?? undefined));
  const organizerOf = (memberships ?? []).filter((m) => m.role === "organizer");

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-8">
      <header className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">{t.dashboard.title}</h1>
          <p className="text-sm text-muted-foreground">
            {t.dashboard.hello} {profile?.display_name ?? user.email}
            {profile?.is_platform_admin ? ` · ${t.dashboard.admin}` : ""}
          </p>
        </div>
        <form action={logout}>
          <Button type="submit" variant="outline">
            {t.auth.logout}
          </Button>
        </form>
      </header>

      {query.registered === "1" ? (
        <p role="status" className="rounded-lg border p-3 text-sm">
          {t.teams.sent}
        </p>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="font-medium">{t.teams.myTeams}</h2>
        {myTeams && myTeams.length > 0 ? (
          <ul className="flex flex-col gap-2">
            {myTeams.map((team) => {
              const tournament = one(team.tournaments);
              return (
                <li key={team.id} className="flex items-start justify-between gap-2 rounded-lg border p-3">
                  <div>
                    <p className="font-medium">{team.name}</p>
                    {tournament ? (
                      <Link href={`/t/${tournament.slug}`} className="text-sm text-muted-foreground underline-offset-4 hover:underline">
                        {tournament.name}
                      </Link>
                    ) : null}
                  </div>
                  <span className="rounded-full border px-2 py-0.5 text-xs">
                    {t.teams.status[team.status as keyof typeof t.teams.status]}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t.teams.noTeams}</p>
        )}
      </section>

      {organizerOf.length > 0 || allTournaments ? (
        <section className="flex flex-col gap-3">
          <h2 className="font-medium">{allTournaments ? t.organizer.allTournaments : t.dashboard.myTournaments}</h2>
          <ul className="flex flex-col gap-2">
            {(allTournaments ?? organizerOf.map((m) => one(m.tournaments)).filter(Boolean)).map((item) => (
              <li key={item!.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
                <Link href={`/t/${item!.slug}`} className="font-medium underline-offset-4 hover:underline">
                  {item!.name}
                </Link>
                <Button size="sm" variant="outline" nativeButton={false} render={<Link href={`/organizer/${item!.id}/teams`} />}>
                  {t.organizer.manageTeams}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}
