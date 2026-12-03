import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { OrganizerNav } from "@/components/organizer/organizer-nav";
import { Button } from "@/components/ui/button";
import { requireTournamentRole } from "@/lib/auth/guards";
import { getI18n } from "@/lib/i18n/server";
import { createClient } from "@/lib/supabase/server";
import { TEAM_STATUSES } from "@/lib/teams/schemas";
import { setTeamStatus } from "./actions";

export default function OrganizerTeamsPage({ params, searchParams }: PageProps<"/organizer/[id]/teams">) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6">
      <Suspense fallback={null}>
        <Content params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const errorKeys = ["nameTaken", "closed", "full", "generic"] as const;

async function Content({
  params,
  searchParams,
}: {
  params: PageProps<"/organizer/[id]/teams">["params"];
  searchParams: PageProps<"/organizer/[id]/teams">["searchParams"];
}) {
  const { t } = await getI18n();
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();
  await requireTournamentRole(id, "organizer");

  const query = await searchParams;
  const errorParam = typeof query.error === "string" ? query.error : null;
  const errorKey = errorKeys.find((k) => k === errorParam);

  const supabase = await createClient();
  const [{ data: tournament }, { data: teams }] = await Promise.all([
    supabase.from("tournaments").select("name, slug, capacity").eq("id", id).maybeSingle(),
    supabase.from("teams").select("id, name, contact_email, status, created_at").eq("tournament_id", id).order("created_at"),
  ]);
  if (!tournament) notFound();

  const rows = teams ?? [];
  const accepted = rows.filter((team) => team.status === "accepted").length;
  // pending first, then the rest
  const order = (s: string) => TEAM_STATUSES.indexOf(s as (typeof TEAM_STATUSES)[number]);
  const sorted = [...rows].sort((a, b) => (a.status === "pending" ? -1 : 0) - (b.status === "pending" ? -1 : 0) || order(a.status) - order(b.status));

  return (
    <>
      <OrganizerNav id={id} current="teams" />
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">{t.organizer.teamsTitle}</h1>
        <p className="text-sm text-muted-foreground">
          {tournament.name} · {accepted}
          {tournament.capacity ? ` / ${tournament.capacity}` : ""} {t.organizer.places}
        </p>
        <Link href={`/t/${tournament.slug}`} className="text-sm underline underline-offset-4">
          {t.organizer.backToTournament}
        </Link>
      </header>

      {errorKey ? (
        <p role="alert" className="rounded-lg border border-destructive/50 p-3 text-sm text-destructive">
          {t.teams.errors[errorKey]}
        </p>
      ) : null}

      {sorted.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.organizer.noTeams}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {sorted.map((team) => (
            <li key={team.id} className="flex flex-col gap-2 rounded-lg border p-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-medium">{team.name}</p>
                  <p className="text-sm text-muted-foreground">{team.contact_email}</p>
                </div>
                <span className="rounded-full border px-2 py-0.5 text-xs">
                  {t.teams.status[team.status as keyof typeof t.teams.status]}
                </span>
              </div>
              <form action={setTeamStatus} className="flex flex-wrap gap-2">
                <input type="hidden" name="teamId" value={team.id} />
                <input type="hidden" name="tournamentId" value={id} />
                {team.status !== "accepted" ? (
                  <Button type="submit" name="status" value="accepted" size="sm">
                    {t.organizer.accept}
                  </Button>
                ) : null}
                {team.status !== "rejected" ? (
                  <Button type="submit" name="status" value="rejected" size="sm" variant="outline">
                    {t.organizer.reject}
                  </Button>
                ) : null}
                {team.status !== "waitlisted" ? (
                  <Button type="submit" name="status" value="waitlisted" size="sm" variant="outline">
                    {t.organizer.waitlist}
                  </Button>
                ) : null}
                {team.status !== "pending" ? (
                  <Button type="submit" name="status" value="pending" size="sm" variant="ghost">
                    {t.organizer.pending}
                  </Button>
                ) : null}
              </form>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
