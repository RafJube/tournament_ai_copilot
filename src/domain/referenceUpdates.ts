import { matchKey, poolKey, resolveSource, type ResolveContext, type Source } from "./plan";
import { computeOverallRanking } from "./overallRanking";
import { computeStandings, type ScoreKind, type StandingRow, type StandingsRules } from "./standings";

// Who plays the matches of the later rounds, now? From the standings of the pools that are over and the winners of the decided
// bracket matches, the teams of every match that has not started yet. Pure: the caller reads the data and writes the result.

export type RefMatch = {
  id: string;
  tour: number;
  stage: "pool" | "knockout";
  poolId: string | null;
  bracket: number | null;
  round: number | null;
  slot: number | null;
  teamA: string | null;
  teamB: string | null;
  sourceA: Source | null;
  sourceB: Source | null;
  status: string;
  scoreA: number | null;
  scoreB: number | null;
  sets: readonly (readonly [number, number])[] | null;
  forfeitBy: string | null;
};
export type RefPool = { id: string; tour: number; position: number; teamIds: readonly string[] | null }; // teamIds: round 1 only (the teams placed in it)

export type ReferenceUpdate = { matchId: string; teamA: string | null; teamB: string | null };

export function computeReferenceUpdates(input: {
  pools: readonly RefPool[];
  matches: readonly RefMatch[];
  rules: StandingsRules;
  kind: ScoreKind;
  trackSetPoints: boolean;
  overallRanking?: readonly string[]; // the sport's order of criteria to compare teams of different pools (the best 3rds)
}): ReferenceUpdate[] {
  const { matches } = input;
  const finished = (status: string) => status === "done" || status === "cancelled";

  // the ranking of every pool that is over (null while it is not)
  const rankings = new Map<string, readonly string[] | null>();
  const rowsOf = new Map<string, readonly StandingRow[] | null>(); // poolKey -> the standings rows, null while not over
  const tours = [...new Set(input.pools.map((p) => p.tour))];
  for (const tour of tours) {
    input.pools.filter((p) => p.tour === tour).sort((a, b) => a.position - b.position).forEach((pool, index) => {
      const own = matches.filter((m) => m.poolId === pool.id);
      if (own.length === 0 || !own.every((m) => finished(m.status))) {
        rankings.set(poolKey(tour, index), null);
        rowsOf.set(poolKey(tour, index), null);
        return;
      }
      const teamIds = pool.teamIds ?? [...new Set(own.flatMap((m) => [m.teamA, m.teamB]).filter((x): x is string => !!x))];
      const ranked = computeStandings(
        teamIds,
        own.filter((m) => m.teamA && m.teamB).map((m) => ({ teamA: m.teamA as string, teamB: m.teamB as string, scoreA: m.scoreA, scoreB: m.scoreB, status: m.status as "done", sets: m.sets ? [...m.sets.map((s) => [s[0], s[1]] as [number, number])] : null, forfeitBy: m.forfeitBy })),
        input.rules, input.kind, undefined, { trackSetPoints: input.trackSetPoints },
      );
      rankings.set(poolKey(tour, index), ranked.map((row) => row.teamId));
      rowsOf.set(poolKey(tour, index), ranked);
    });
  }

  // the best teams of each rank across the pools of a round, once EVERY pool of that round is over ("the best 3rds")
  const best = new Map<string, readonly string[] | null>();
  for (const tour of tours) {
    const keys = input.pools.filter((p) => p.tour === tour).sort((a, b) => a.position - b.position).map((_, index) => poolKey(tour, index));
    const over = keys.every((key) => rowsOf.get(key));
    const maxRank = Math.max(0, ...keys.map((key) => rowsOf.get(key)?.length ?? 0));
    for (let rank = 1; rank <= maxRank; rank++) {
      if (!over) { best.set(`${tour}:${rank}`, null); continue; }
      const candidates = keys.flatMap((key, index) => {
        const row = rowsOf.get(key)?.[rank - 1];
        return row ? [{ teamId: row.teamId, teamName: row.teamId, poolId: String(index), poolName: String(index), rank: row.rank, played: row.played, wins: row.wins, draws: row.draws, losses: row.losses, scoreFor: row.scoreFor, scoreAgainst: row.scoreAgainst, difference: row.difference, pointDifference: row.pointDifference, points: row.points }] : [];
      });
      best.set(`${tour}:${rank}`, computeOverallRanking(candidates, input.overallRanking).map((r) => r.teamId));
    }
  }

  // the winner of every decided bracket match
  const winners = new Map<string, string | null>();
  for (const m of matches) {
    if (m.stage !== "knockout" || m.bracket === null || m.round === null || m.slot === null) continue;
    const decided = m.status === "done" && m.teamA && m.teamB && m.scoreA !== null && m.scoreB !== null && m.scoreA !== m.scoreB;
    winners.set(matchKey(m.tour, m.bracket, m.round, m.slot), decided ? (m.scoreA! > m.scoreB! ? m.teamA : m.teamB) : null);
  }

  const ctx: ResolveContext = { rankings, winners, best };
  return matches
    .filter((m) => m.status === "scheduled" && (m.sourceA || m.sourceB))
    .flatMap((m) => {
      const teamA = m.sourceA ? resolveSource(ctx, m.sourceA) : m.teamA;
      const teamB = m.sourceB ? resolveSource(ctx, m.sourceB) : m.teamB;
      return teamA === m.teamA && teamB === m.teamB ? [] : [{ matchId: m.id, teamA, teamB }];
    });
}
