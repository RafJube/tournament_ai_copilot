import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { ChosenFormat } from "@/components/organizer/chosen-format";
import { OrganizerNav } from "@/components/organizer/organizer-nav";
import { Button } from "@/components/ui/button";
import { requireTournamentRole } from "@/lib/auth/guards";
import { getI18n } from "@/lib/i18n/server";
import { createClient } from "@/lib/supabase/server";
import { TEAM_STATUSES } from "@/lib/teams/schemas";
import { isFormatLocked } from "@/lib/tournaments/schemas";
import { cancelForfeit, forfeitTeam, replaceEmptyTeam, setTeamStatus } from "./actions";

export default function OrganizerTeamsPage({ params, searchParams }: PageProps<"/organizer/[id]/teams">) {
  return (
    <>
      <Suspense fallback={null}>
        <OrganizerNav params={params} current="teams" />
      </Suspense>
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-6">
      <Suspense fallback={null}>
        <ChosenFormat params={params} />
      </Suspense>
      <Suspense fallback={null}>
        <Content params={params} searchParams={searchParams} />
      </Suspense>
      </main>
    </>
  );
}

const errorKeys = ["nameTaken", "closed", "full", "started", "notRunning", "forfeitInvalid", "forfeitConfirm", "needMigration", "noField", "noRoom", "conflict", "generic"] as const;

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
  const [{ data: tournament }, withForfeit] = await Promise.all([
    supabase.from("tournaments").select("name, slug, capacity, status").eq("id", id).maybeSingle(),
    supabase.from("teams").select("id, name, contact_email, status, created_at, forfeited_at, pool_id, is_placeholder").eq("tournament_id", id).order("created_at"),
  ]);
  if (!tournament) notFound();
  // transitional: before migration 0014 the column does not exist
  type TeamRow = { id: string; name: string; contact_email: string; status: string; created_at: string; forfeited_at?: string | null; pool_id?: string | null; is_placeholder?: boolean };
  let teams: TeamRow[] | null = withForfeit.data as TeamRow[] | null;
  if (withForfeit.error) {
    const plain = await supabase.from("teams").select("id, name, contact_email, status, created_at").eq("tournament_id", id).order("created_at");
    teams = plain.data as TeamRow[] | null;
  }
  const started = isFormatLocked(tournament.status); // running or done: statuses frozen, only a forfeit remains
  const num = (key: string) => (typeof query[key] === "string" && /^\d+$/.test(query[key] as string) ? Number(query[key]) : null);
  const replanned = num("replanned");
  const forfeitCancelled = num("forfeitCancelled");
  const forfeitCount = typeof query.forfeited === "string" && /^\d+$/.test(query.forfeited) ? Number(query.forfeited) : null;

  const rows = teams ?? [];
  const accepted = rows.filter((team) => team.status === "accepted" && !team.is_placeholder).length; // the empty teams are not registrations
  const emptyTeams = rows.filter((team) => team.is_placeholder);
  // pending first, then the rest
  const order = (s: string) => TEAM_STATUSES.indexOf(s as (typeof TEAM_STATUSES)[number]);
  const sorted = [...rows].sort((a, b) => (a.status === "pending" ? -1 : 0) - (b.status === "pending" ? -1 : 0) || order(a.status) - order(b.status));

  return (
    <>
      <header className="flex flex-col gap-1">
        <h2 className="font-display text-2xl font-bold">{t.organizer.teamsTitle}</h2>
        <p className="text-sm text-muted-foreground">
          {accepted}
          {tournament.capacity ? ` / ${tournament.capacity}` : ""} {t.organizer.places}
        </p>
      </header>

      {errorKey ? (
        <p role="alert" className="rounded-lg border border-destructive/50 p-3 text-sm text-destructive">
          {t.teams.errors[errorKey]}
        </p>
      ) : null}

      {forfeitCount !== null ? (
        <p role="status" className="rounded-lg border p-3 text-sm">
          {(forfeitCount === 1 ? t.organizer.forfeitDone : t.organizer.forfeitDoneMany).replace("{n}", String(forfeitCount))}
        </p>
      ) : null}
      {forfeitCount !== null && replanned !== null ? (
        <p role="status" className="rounded-lg border p-3 text-sm">
          {typeof query.replanFailed === "string"
            ? t.organizer.forfeitReplanFailed.replace("{reason}", query.replanFailed)
            : replanned === 0
              ? t.organizer.forfeitReplannedNone
              : `${(replanned === 1 ? t.organizer.forfeitReplanned : t.organizer.forfeitReplannedMany).replace("{n}", String(replanned))}${num("gain") ? ` ${t.organizer.forfeitGain.replace("{min}", String(num("gain")))}` : ""}`}
        </p>
      ) : null}
      {forfeitCancelled !== null ? (
        <p role="status" className="rounded-lg border p-3 text-sm">
          {(forfeitCancelled === 1 ? t.organizer.forfeitCancelled : t.organizer.forfeitCancelledMany).replace("{n}", String(forfeitCancelled))}
        </p>
      ) : null}
      {started ? <p className="rounded-lg border border-amber-500/60 p-3 text-sm">{t.organizer.startedNote}</p> : null}

      {sorted.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.organizer.noTeams}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {sorted.map((team) => (
            <li key={team.id} className="flex overflow-hidden rounded-xl border bg-card shadow-sm">
              {/* the initial on a coloured panel: navy accepted, orange pending, yellow waiting list, grey refused or withdrawn, red forfeit */}
              <span
                aria-hidden
                className={`flex w-14 shrink-0 items-center justify-center font-display text-3xl font-bold ${
                  team.forfeited_at ? "bg-destructive text-white"
                  : team.status === "accepted" ? "bg-navy text-white"
                  : team.status === "pending" ? "bg-court text-white"
                  : team.status === "waitlisted" ? "bg-sun text-foreground"
                  : "bg-muted text-muted-foreground"
                }`}
              >
                {team.name.trim().charAt(0).toUpperCase()}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-2 p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="break-words font-display text-xl font-semibold leading-tight">{team.name}</p>
                  {team.is_placeholder ? <p className="text-sm text-muted-foreground">{t.organizer.emptyTeamHint}</p> : <p className="break-all text-sm text-muted-foreground">{team.contact_email}</p>}
                </div>
                <span className="flex flex-wrap justify-end gap-1">
                  {team.is_placeholder ? (
                    <span className="rounded-full border border-dashed px-2.5 py-0.5 text-xs font-semibold">{t.organizer.emptyBadge}</span>
                  ) : (
                    <span className="rounded-full border px-2.5 py-0.5 text-xs font-semibold">
                      {t.teams.status[team.status as keyof typeof t.teams.status]}
                    </span>
                  )}
                  {team.forfeited_at ? (
                    <span className="rounded-full bg-destructive px-2.5 py-0.5 text-xs font-bold text-white">{t.organizer.forfeitBadge}</span>
                  ) : null}
                </span>
              </div>
              {team.is_placeholder ? null : started ? (
                tournament.status === "running" && team.status === "accepted" && !team.forfeited_at ? (
                  <form action={forfeitTeam} className="flex flex-wrap items-center gap-3">
                    <input type="hidden" name="teamId" value={team.id} />
                    <input type="hidden" name="tournamentId" value={id} />
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name="confirm" required className="size-4 accent-court" />
                      {t.organizer.forfeitConfirm}
                    </label>
                    <Button type="submit" size="sm" variant="outline">
                      {t.organizer.forfeit}
                    </Button>
                  </form>
                ) : tournament.status === "running" && team.forfeited_at ? (
                  <form action={cancelForfeit}>
                    <input type="hidden" name="teamId" value={team.id} />
                    <input type="hidden" name="tournamentId" value={id} />
                    <Button type="submit" size="sm" variant="outline">{t.organizer.cancelForfeit}</Button>
                  </form>
                ) : null
              ) : (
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
              )}
              {!started && !team.is_placeholder && !team.pool_id && team.status !== "rejected" && team.status !== "withdrawn" && emptyTeams.length > 0 ? (
                <form action={replaceEmptyTeam} className="flex flex-wrap items-center gap-2">
                  <input type="hidden" name="teamId" value={team.id} />
                  <input type="hidden" name="tournamentId" value={id} />
                  <select name="placeholderId" aria-label={t.organizer.replaceEmptyLabel} className="h-9 rounded-lg border bg-background px-2 text-sm">
                    {emptyTeams.map((empty) => <option key={empty.id} value={empty.id}>{t.organizer.replaceEmptyLabel} {empty.name}</option>)}
                  </select>
                  <Button type="submit" size="sm" variant="outline">{t.organizer.replaceEmpty}</Button>
                </form>
              ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
