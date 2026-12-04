import { computeFinalRanking, computeStandings, knockoutRoundName, type FinalRow, type FinalStage, type PoolStandingRow } from "@/domain";
import type { Messages } from "@/lib/i18n/fr";
import type { PublicTournament } from "@/lib/tournaments/public";

// The standings of every pool (of every round) and the overall ranking of a public tournament, from its finished matches. Shared by the
// public page and by the chat API, so both say the same thing.

export type PoolGroup = { poolId: string; poolName: string; tour: number; rows: (ReturnType<typeof computeStandings>[number] & { teamName: string })[] };

export function computePoolGroups(tournament: PublicTournament, decorate: (teamId: string, name: string) => string = (_id, name) => name): PoolGroup[] {
  if (!tournament.standings || !tournament.matches.some((m) => m.status === "done")) return [];
  const standings = tournament.standings;
  return tournament.pools.map((pool) => {
    const names = new Map(pool.teams.map((team) => [team.id, team.name]));
    const rows = computeStandings(
      pool.teams.map((team) => team.id),
      tournament.matches
        .filter((m) => m.poolId === pool.id && m.teamAId !== null && m.teamBId !== null)
        .map((m) => ({ teamA: m.teamAId as string, teamB: m.teamBId as string, scoreA: m.scoreA, scoreB: m.scoreB, status: m.status, sets: m.sets, forfeitBy: m.forfeitTeamId })),
      standings.rules,
      standings.kind,
      (id) => names.get(id) ?? id,
      { trackSetPoints: standings.trackSetPoints },
    ).map((row) => ({ ...row, teamName: decorate(row.teamId, names.get(row.teamId) ?? "?") }));
    return { poolId: pool.id, poolName: pool.name, tour: pool.tour, rows };
  });
}

// Overall ranking: how far each team went (bracket stage, pools round), then the sport's criteria. Empty before any match is finished.
export function computeTournamentRanking(tournament: PublicTournament, groups: PoolGroup[]): FinalRow[] {
  const byTour = new Map<number, PoolStandingRow[]>();
  for (const group of groups) {
    const rows = group.rows.map((row) => ({
      teamId: row.teamId, teamName: row.teamName, poolId: group.poolId, poolName: group.poolName, rank: row.rank,
      played: row.played, wins: row.wins, draws: row.draws, losses: row.losses,
      scoreFor: row.scoreFor, scoreAgainst: row.scoreAgainst, difference: row.difference, pointDifference: row.pointDifference, points: row.points,
    }));
    byTour.set(group.tour, [...(byTour.get(group.tour) ?? []), ...rows]);
  }
  return computeFinalRanking({
    poolRounds: [...byTour.entries()].map(([tour, rows]) => ({ tour, rows })),
    knockout: tournament.matches
      .filter((m) => m.stage === "knockout" && m.bracket !== null && m.roundNo !== null && m.status !== "cancelled")
      .map((m) => ({ bracket: m.bracket as number, round: m.roundNo as number, teamA: m.teamAId, teamB: m.teamBId, scoreA: m.scoreA, scoreB: m.scoreB, status: m.status })),
    criteria: tournament.standings?.overallRanking,
  });
}

// How far a team went, in words: "Champion", "Finalist", "Semi-finals", "Consolation · Quarter-finals", "Round 2 · pools".
export function stageLabel(stage: FinalStage, t: Messages): string {
  const sts = t.tournament.standings;
  if (stage.kind === "pools") return sts.stagePools.replace("{n}", String(stage.tour));
  const prefix = stage.bracket === 2 ? `${sts.stageConsolation} · ` : "";
  if (stage.kind === "champion") return `${prefix}${sts.stageChampion}`;
  if (stage.kind === "finalist") return `${prefix}${sts.stageFinalist}`;
  const name = knockoutRoundName(stage.teams);
  return `${prefix}${name.name === "round_of" ? t.planning.finals.rounds.round_of.replace("{n}", String(name.of)) : t.planning.finals.rounds[name.name]}`;
}
