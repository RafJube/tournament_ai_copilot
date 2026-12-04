import { AutoFilterForm } from "@/components/ui/auto-filter-form";
import { formatDate, formatTime } from "@/lib/format";
import { poolColor } from "@/lib/poolColors";
import { getI18n } from "@/lib/i18n/server";
import { publicLabelers } from "@/lib/tournaments/publicLabels";
import type { PublicTournament } from "@/lib/tournaments/public";
import { MatchCard } from "./matches-view";
import type { PoolStandings } from "./standings";

// "My team": pick a team (no account needed), see the next match big, then every match of the team
export async function MyTeamView({ tournament, teamId, groups }: { tournament: PublicTournament; teamId: string; groups: PoolStandings[] }) {
  const { t, locale } = await getI18n();
  const labels = publicLabelers(tournament, t, locale);
  const teams = [...tournament.pools.flatMap((p) => p.teams), ...tournament.unassignedTeams].sort((a, b) => a.name.localeCompare(b.name));
  const team = teams.find((x) => x.id === teamId);
  const mine = team ? tournament.matches.filter((m) => m.teamAId === team.id || m.teamBId === team.id) : [];
  const next = mine.find((m) => m.status === "in_progress") ?? mine.find((m) => m.status === "scheduled");
  const opponent = (m: (typeof mine)[number]) => (m.teamAId === team?.id ? m.teamB : m.teamA);
  const poolName = new Map(tournament.pools.map((p) => [p.id, p.name]));
  const poolIndex = new Map(tournament.pools.map((p, i) => [p.id, i]));
  let rank = "";
  let rankPoolId: string | null = null;
  for (const g of groups) {
    const row = g.rows.find((r) => r.teamId === team?.id);
    if (row) rank = t.tournament.myTeam.rankIn.replace("{rank}", String(row.rank)).replace("{pool}", g.poolName);
    if (row) rankPoolId = g.poolId;
  }

  return (
    <div className="flex flex-col gap-4">
      <AutoFilterForm className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="tab" value="myteam" />
        <label className="flex flex-col gap-1 text-sm font-semibold text-muted-foreground">
          {t.tournament.myTeam.choose}
          <select name="team" defaultValue={teamId} className="h-11 min-w-56 rounded-lg border bg-card px-3 text-base">
            <option value="">—</option>
            {teams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
        <noscript><button type="submit" className="h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground">{t.tournament.filters.apply}</button></noscript>
      </AutoFilterForm>

      {!team ? (
        <p className="rounded-xl bg-muted p-8 text-center text-muted-foreground">{t.tournament.myTeam.chooseHelp}</p>
      ) : (
        <>
          <div className="rounded-2xl border-b-4 border-court bg-navy p-5 text-white">
            <p className="text-sm text-white/70">{next?.status === "in_progress" ? t.tournament.myTeam.live : t.tournament.myTeam.next}</p>
            {next ? (
              <>
                <p className="font-display text-4xl font-extrabold leading-none sm:text-5xl">
                  {formatTime(next.startsAt, locale)}{next.fieldName ? ` · ${next.fieldName}` : ""}
                </p>
                <p className="mt-2 text-white/80">
                  {t.tournament.myTeam.vs} <b className="text-white">{opponent(next)}</b>
                  {rank ? " · " : ""}
                  {rank ? <span className={`rounded-full px-2 py-0.5 text-sm font-bold ${poolColor(rankPoolId ? poolIndex.get(rankPoolId) : null).chip}`}>{rank}</span> : null}
                </p>
                <p className="text-sm text-white/60">{formatDate(next.startsAt, locale)}</p>
              </>
            ) : (
              <>
                <p className="font-display text-3xl font-extrabold">{mine.length ? t.tournament.myTeam.noneLeft : t.tournament.myTeam.noMatches}</p>
                {rank ? <p className="mt-1"><span className={`rounded-full px-2 py-0.5 text-sm font-bold ${poolColor(rankPoolId ? poolIndex.get(rankPoolId) : null).chip}`}>{rank}</span></p> : null}
              </>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {mine.map((m) => <MatchCard key={m.id} m={m} highlight={team.id} names={[labels.teamA(m), labels.teamB(m)]} poolName={m.poolId ? poolName.get(m.poolId) : labels.roundLabel(m)} poolIndex={m.poolId ? poolIndex.get(m.poolId) : null} />)}
          </div>
        </>
      )}
    </div>
  );
}
