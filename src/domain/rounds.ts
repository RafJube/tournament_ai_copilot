import { assignPools } from "./pools";
import { qualifiedBrackets, type PoolRanking } from "./knockout";

// A tournament is played in ROUNDS (tours). Each round is either pools (round-robin) or direct elimination (a bracket).
// Round 1 is always pools. A pools round followed by another round qualifies a number of teams per pool for it.
// A bracket (elimination) round is always the last one. Pure functions, no I/O.

export const MAX_ROUNDS = 4;
export type RoundType = "pools" | "knockout";

// What the organizer (or the AI) wrote for a round; null = "I don't know": left to the AI proposals.
// `size` (direct elimination only): the number of teams the bracket starts with, a power of two (2 = straight to the final, 4 = semi-finals,
// 8 = quarter-finals, 16 = 1/8, 32 = 1/16): the teams are the best of the previous round, completed by the best next-ranked ones.
export type RoundSetting = { type: RoundType | null; pools: number | null; qualifiers: number | null; brackets: 1 | 2 | null; size: number | null };
export type RoundsSetting = { count: number | null; list: readonly Partial<RoundSetting>[] };

// What the code uses: every blank filled with a default.
// size null = not given: the bracket takes `qualifiers` teams of every pool of the previous round (see plan.ts)
export type EffectiveRound = { tour: number; type: RoundType; pools: number; qualifiers: number; brackets: 1 | 2; size: number | null };

// null count = "I don't know": until the AI decides, the tournament is played in one round of pools.
export function effectiveRounds(setting: RoundsSetting | undefined, poolCount: number): EffectiveRound[] {
  const count = setting?.count ?? 1;
  return Array.from({ length: count }, (_, i) => {
    const s = setting?.list[i] ?? {};
    const last = i === count - 1;
    // defaults: round 1 pools, the following rounds pools until the last one, which is a bracket
    const type: RoundType = i === 0 ? "pools" : (s.type ?? (last ? "knockout" : "pools"));
    return {
      tour: i + 1,
      type,
      pools: i === 0 ? poolCount : (s.pools ?? 1),
      qualifiers: s.qualifiers ?? 2,
      brackets: s.brackets === 2 ? 2 : 1,
      size: type === "knockout" && typeof s.size === "number" ? s.size : null,
    };
  });
}

export type RoundsIssue = "first_round_pools" | "bracket_not_last" | "no_qualifiers" | "bad_size";

export const isBracketSize = (n: number) => Number.isInteger(n) && n >= 2 && n <= 64 && (n & (n - 1)) === 0;

// A bracket must be the last round, round 1 is pools, and a pools round that feeds the next one needs qualifiers.
export function validateRounds(rounds: readonly EffectiveRound[]): RoundsIssue[] {
  const issues = new Set<RoundsIssue>();
  rounds.forEach((r, i) => {
    if (i === 0 && r.type !== "pools") issues.add("first_round_pools");
    if (r.type === "knockout" && i < rounds.length - 1) issues.add("bracket_not_last");
    if (r.type === "pools" && i < rounds.length - 1 && !(r.qualifiers >= 1)) issues.add("no_qualifiers");
    if (r.size !== null && !isBracketSize(r.size)) issues.add("bad_size");
  });
  return [...issues];
}

// Name of a pool of round `tour` ("Poule A" in round 1, "Poule A · T2" later).
export const roundPoolName = (prefix: string, letter: string, tour: number) => (tour === 1 ? `${prefix} ${letter}` : `${prefix} ${letter} · T${tour}`);

// ---- the teams that go through (real) ----

// Seeds (team ids, best first) sent by a pools round to the next one: the first `qualifiers` of every pool.
export const qualifiedSeeds = (rankings: readonly PoolRanking[], qualifiers: number): string[] => qualifiedBrackets(rankings, qualifiers, 1)[0] ?? [];

// Pools of the next round: the seeds are dealt in order (seed 1 pool A, seed 2 pool B, seed 3 pool A...).
export const dealIntoPools = (seeds: readonly string[], poolCount: number): string[][] => assignPools(seeds, Math.max(1, Math.min(poolCount, Math.floor(seeds.length / 2) || 1)));
