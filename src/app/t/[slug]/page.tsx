import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { ChatWidget } from "@/components/tournament/chat-widget";
import { LiveRefresh } from "@/components/tournament/live-refresh";
import { Bracket } from "@/components/tournament/bracket";
import { MatchesView } from "@/components/tournament/matches-view";
import { MyTeamView } from "@/components/tournament/my-team-view";
import { OverallStandings, Standings, type PoolStandings } from "@/components/tournament/standings";
import { StatusBadge } from "@/components/tournament/status-badge";
import { Teams } from "@/components/tournament/teams";
import { computeOverallRanking } from "@/domain/overallRanking";
import { computeStandings } from "@/domain/standings";
import { formatDate, formatTime } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { getPublicTournament } from "@/lib/tournaments/public";

export default function TournamentPage({ params, searchParams }: PageProps<"/t/[slug]">) {
  // params, search params and the session cookie are runtime data: read them under <Suspense> (Cache Components)
  return (
    <Suspense fallback={null}>
      <TournamentContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}

const TABS = ["matches", "standings", "finals", "teams", "myteam"] as const;
type Tab = (typeof TABS)[number];
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

async function TournamentContent({ params, searchParams }: { params: PageProps<"/t/[slug]">["params"]; searchParams: PageProps<"/t/[slug]">["searchParams"] }) {
  const { t, locale } = await getI18n();
  const { slug } = await params;
  const query = await searchParams;
  const tournament = await getPublicTournament(slug);
  if (!tournament) notFound();
  const chatUrl = process.env.NEXT_PUBLIC_N8N_CHAT_URL || null;

  // default tab follows the life of the tournament: running -> matches, finished -> standings, upcoming -> teams
  const fallback: Tab = tournament.status === "running" ? "matches" : tournament.status === "done" ? "standings" : "teams";
  const requested = one(query.tab);
  const tab: Tab = (TABS as readonly string[]).includes(requested) ? (requested as Tab) : fallback;
  const teamId = one(query.team);

  // standings per pool, from the finished matches; shown as soon as one match is finished
  const standingGroups: PoolStandings[] =
    tournament.standings && tournament.matches.some((m) => m.status === "done")
      ? tournament.pools.map((pool) => {
          const forfeited = new Set(tournament.matches.map((m) => m.forfeitTeamId).filter((x): x is string => !!x));
          const names = new Map(pool.teams.map((team) => [team.id, team.name]));
          const rows = computeStandings(
            pool.teams.map((team) => team.id),
            tournament.matches
              .filter((m) => m.poolId === pool.id && m.teamAId !== null && m.teamBId !== null)
              .map((m) => ({ teamA: m.teamAId as string, teamB: m.teamBId as string, scoreA: m.scoreA, scoreB: m.scoreB, status: m.status, sets: m.sets, forfeitBy: m.forfeitTeamId })),
            tournament.standings!.rules,
            tournament.standings!.kind,
            (id) => names.get(id) ?? id,
            { trackSetPoints: tournament.standings!.trackSetPoints },
          ).map((row) => ({ ...row, teamName: `${names.get(row.teamId) ?? "?"}${forfeited.has(row.teamId) ? ` (${t.organizer.forfeitBadge.toLowerCase()})` : ""}` }));
          return { poolId: pool.id, poolName: pool.name, rows };
        })
      : [];

  // overall ranking of the whole tournament, only when the organizer asked for it
  const overall = tournament.showOverallRanking
    ? computeOverallRanking(
        standingGroups.flatMap((group) =>
          group.rows.map((row) => ({
            teamId: row.teamId, teamName: row.teamName, poolId: group.poolId, poolName: group.poolName, rank: row.rank,
            played: row.played, wins: row.wins, draws: row.draws, losses: row.losses,
            scoreFor: row.scoreFor, scoreAgainst: row.scoreAgainst, difference: row.difference, pointDifference: row.pointDifference, points: row.points,
          })),
        ),
        tournament.standings?.overallRanking,
      )
    : [];

  const counted = tournament.matches.filter((m) => m.status !== "cancelled");
  const played = counted.filter((m) => m.status === "done").length;
  const percent = counted.length ? Math.round((played / counted.length) * 100) : 0;
  const href = (key: Tab) => `/t/${tournament.slug}?tab=${key}${teamId && (key === "matches" || key === "myteam") ? `&team=${teamId}` : ""}`;

  return (
    <>
      <header className="border-b-4 border-court bg-navy text-white">
        <div className="mx-auto grid w-full max-w-5xl gap-x-8 gap-y-4 px-4 pt-6 sm:grid-cols-[minmax(0,1fr)_minmax(0,300px)] sm:items-end">
          <div className="flex flex-col gap-2">
            <p className="text-sm font-semibold uppercase tracking-widest text-sun">{tournament.discipline}</p>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="font-display text-4xl font-extrabold leading-none text-balance sm:text-5xl">{tournament.name}</h1>
              <StatusBadge status={tournament.status} onDark />
            </div>
            <p className="text-white/75">
              {formatDate(tournament.startsAt, locale)}
              {tournament.endsAt ? ` · ${formatTime(tournament.startsAt, locale)} – ${formatTime(tournament.endsAt, locale)}` : ""}
              {tournament.venue ? ` · ${tournament.venue}` : ""}
            </p>
            {tournament.status === "open" ? (
              <div className="pt-1">
                <Button className="bg-court text-white hover:bg-court/90" nativeButton={false} render={<Link href={`/t/${tournament.slug}/register`} />}>
                  {t.teams.register}
                </Button>
              </div>
            ) : null}
          </div>
          {counted.length > 0 ? (
            <div>
              <div className="flex items-baseline justify-between text-sm text-white/75">
                <span>{t.tournament.progress}</span>
                <b className="font-display text-2xl text-white">{played}/{counted.length}</b>
              </div>
              <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-white/15" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full rounded-full bg-sun transition-all" style={{ width: `${percent}%` }} />
              </div>
            </div>
          ) : null}
          <nav aria-label="Sections" className="-mx-1 flex gap-1 overflow-x-auto sm:col-span-2">
            {TABS.map((key) => (
              <Link
                key={key}
                href={href(key)}
                scroll={false}
                aria-current={key === tab ? "page" : undefined}
                className={`flex min-h-11 shrink-0 items-center rounded-t-lg px-4 text-base font-semibold transition focus-visible:outline-2 focus-visible:outline-sun ${
                  key === tab ? "bg-background text-foreground" : "text-white/75 hover:bg-white/10 hover:text-white"
                }`}
              >
                {t.tournament.tabs[key]}
              </Link>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-6">
        {tab === "matches" ? (
          <>
            <div className="flex justify-end"><LiveRefresh tournamentId={tournament.id} liveLabel={t.tournament.live} /></div>
            <MatchesView tournament={tournament} teamId={teamId} hidePlayed={one(query.hide) === "1"} view={one(query.view) === "rounds" ? "rounds" : "all"} />
          </>
        ) : null}
        {tab === "standings" ? (
          standingGroups.length > 0 ? (
            <>
              <div className="flex justify-end"><LiveRefresh tournamentId={tournament.id} liveLabel={t.tournament.live} /></div>
              {overall.length > 0 ? <OverallStandings rows={overall} poolOrder={tournament.pools.map((p) => p.id)} criteria={tournament.standings?.overallRanking ?? ["points", "difference"]} labels={t.tournament.standings} /> : null}
              <Standings groups={standingGroups} labels={t.tournament.standings} />
            </>
          ) : (
            <p className="rounded-xl bg-muted p-8 text-center text-muted-foreground">{t.tournament.standings.none}</p>
          )
        ) : null}
        {tab === "finals" ? <Bracket tournament={tournament} /> : null}
        {tab === "teams" ? <Teams pools={tournament.pools} unassignedTeams={tournament.unassignedTeams} /> : null}
        {tab === "myteam" ? <MyTeamView tournament={tournament} teamId={teamId} groups={standingGroups} /> : null}
      </main>

      {/* the chat is optional: without NEXT_PUBLIC_N8N_CHAT_URL (or if n8n is down) the page works as before */}
      {chatUrl ? <ChatWidget webhookUrl={chatUrl} tournamentSlug={tournament.slug} locale={locale} labels={t.chat} /> : null}
    </>
  );
}
