import { z } from "zod";
import { assignPools } from "./pools";
import { bracketPositions, scheduleKnockoutRound } from "./knockout";
import { generateSchedule } from "./schedule";
import type { EffectiveRound } from "./rounds";

// The WHOLE planning is generated at once, every round included. A match of a later round does not know its teams yet: it
// carries where each team will come from (a SOURCE). When the pools or matches a source points to are finished, the teams are
// filled in (resolveSource). Pure functions, no I/O.

// "the 2nd of pool 1 of round 1" or "the winner of match (round 3, bracket 1, round 0 of the bracket, slot 1)".
// `pool` = index of the pool in its round (0-based, by position).
// "best": the n-th best of the teams that finished at that rank in their pool (the best 3rds, to complete a bracket).
export type Source =
  | { k: "rank"; tour: number; pool: number; rank: number }
  | { k: "best"; tour: number; rank: number; nth: number }
  | { k: "winner"; tour: number; bracket: number; round: number; slot: number };

export const sourceSchema = z.union([
  z.object({ k: z.literal("rank"), tour: z.number().int().min(1), pool: z.number().int().min(0), rank: z.number().int().min(1) }).strict(),
  z.object({ k: z.literal("best"), tour: z.number().int().min(1), rank: z.number().int().min(1), nth: z.number().int().min(1) }).strict(),
  z.object({ k: z.literal("winner"), tour: z.number().int().min(1), bracket: z.number().int().min(1), round: z.number().int().min(0), slot: z.number().int().min(0) }).strict(),
]);

export const sourceKey = (s: Source): string => (s.k === "rank" ? `rank:${s.tour}:${s.pool}:${s.rank}` : s.k === "best" ? `best:${s.tour}:${s.rank}:${s.nth}` : `win:${s.tour}:${s.bracket}:${s.round}:${s.slot}`);
export const poolKey = (tour: number, pool: number) => `${tour}:${pool}`;
export const matchKey = (tour: number, bracket: number, round: number, slot: number) => `${tour}:${bracket}:${round}:${slot}`;

export type PlannedLaterPool = { tour: number; index: number };
export type PlannedLaterMatch = {
  tour: number;
  stage: "pool" | "knockout";
  laterPool: number | null; // index in the list of the later pools (knockout: null)
  bracket: number | null;
  round: number | null;
  slot: number | null;
  sourceA: Source;
  sourceB: Source;
  fieldId: string;
  startsAt: Date;
  endsAt: Date;
};

const MINUTE = 60_000;
const nextPowerOfTwo = (n: number) => { let size = 1; while (size < n) size *= 2; return size; };

// Sources of the teams a pools round sends on: the first `qualifiers` of every pool, rank by rank, pool by pool.
export function qualifierSources(tour: number, poolSizes: readonly number[], from: number, to: number): Source[] {
  const result: Source[] = [];
  for (let rank = from; rank <= to; rank++) poolSizes.forEach((size, pool) => { if (rank <= size) result.push({ k: "rank", tour, pool, rank }); });
  return result;
}

// The teams of a bracket that starts with `size` teams (a power of two): the best of the previous round, rank by rank (all the 1st,
// then all the 2nd...), and when the last rank is only partly needed, the BEST of that rank across the pools ("the 2 best 3rds").
// `rest` = everybody else, for a consolation bracket. Fewer teams than `size`: all of them.
export function bracketSeedSources(tour: number, poolSizes: readonly number[], size: number): { main: Source[]; rest: Source[] } {
  const main: Source[] = [];
  const rest: Source[] = [];
  let remaining = size;
  const maxRank = Math.max(0, ...poolSizes);
  for (let rank = 1; rank <= maxRank; rank++) {
    const sources = qualifierSources(tour, poolSizes, rank, rank);
    if (remaining >= sources.length) {
      main.push(...sources);
      remaining -= sources.length;
    } else if (remaining > 0) {
      sources.forEach((_, i) => (i < remaining ? main : rest).push({ k: "best", tour, rank, nth: i + 1 }));
      remaining = 0;
    } else {
      rest.push(...sources);
    }
  }
  return { main, rest };
}

// The matches of every round after the first, with times and fields, from the pools of round 1 (their sizes) and the plan.
// Rounds follow each other: a round starts after the end of the previous one (and its break). null when a round cannot be
// played (fewer than 2 teams go through).
export function buildLaterRounds(input: {
  rounds: readonly EffectiveRound[];
  firstRoundPoolSizes: readonly number[];
  firstRoundEnd: Date;
  fieldIds: readonly string[];
  matchMinutes: number;
  breakMinutes: number;
}): { pools: PlannedLaterPool[]; matches: PlannedLaterMatch[] } | null {
  const { rounds, fieldIds, matchMinutes, breakMinutes } = input;
  const pools: PlannedLaterPool[] = [];
  const matches: PlannedLaterMatch[] = [];
  let previousSizes = [...input.firstRoundPoolSizes];
  let cursor = new Date(input.firstRoundEnd.getTime() + breakMinutes * MINUTE);

  for (const round of rounds.slice(1)) {
    const before = rounds[round.tour - 2];
    if (before.type !== "pools") return null;
    // a bracket with a given size takes the best teams of the previous round up to that size; otherwise `qualifiers` of every pool
    const sized = round.type === "knockout" && round.size !== null ? bracketSeedSources(round.tour - 1, previousSizes, round.size) : null;
    const seeds = sized ? sized.main : qualifierSources(round.tour - 1, previousSizes, 1, before.qualifiers);
    if (seeds.length < 2) return null;

    if (round.type === "pools") {
      const count = Math.max(1, Math.min(round.pools, Math.floor(seeds.length / 2) || 1));
      const dealt = assignPools(seeds.map((_, i) => String(i)), count);
      const bySource = new Map<string, Source>();
      const planned = generateSchedule({
        pools: dealt.map((ids, index) => ({
          poolId: String(index),
          teamIds: ids.map((i) => { const s = seeds[Number(i)]; bySource.set(sourceKey(s), s); return sourceKey(s); }),
        })),
        fieldIds,
        startsAt: cursor,
        rules: { match_duration_minutes: matchMinutes, break_minutes: breakMinutes },
      });
      const firstPool = pools.length;
      dealt.forEach((_, index) => pools.push({ tour: round.tour, index }));
      for (const m of planned) {
        matches.push({
          tour: round.tour, stage: "pool", laterPool: firstPool + Number(m.poolId), bracket: null, round: null, slot: null,
          sourceA: bySource.get(m.teamA)!, sourceB: bySource.get(m.teamB)!, fieldId: m.fieldId, startsAt: m.startsAt, endsAt: m.endsAt,
        });
      }
      cursor = new Date(Math.max(...planned.map((m) => m.endsAt.getTime())) + breakMinutes * MINUTE);
      previousSizes = dealt.map((ids) => ids.length);
    } else {
      const maxSize = Math.max(0, ...previousSizes);
      const brackets: Source[][] = [seeds];
      if (round.brackets === 2) brackets.push(sized ? sized.rest : qualifierSources(round.tour - 1, previousSizes, before.qualifiers + 1, maxSize));
      // every bracket, round of the bracket by round of the bracket: entries = where each slot's team comes from (null = bye)
      type Pending = { bracket: number; round: number; slot: number; a: Source; b: Source };
      const perRound = new Map<number, Pending[]>();
      brackets.forEach((list, index) => {
        if (list.length < 2) return;
        const bracket = index + 1;
        let entries: (Source | null)[] = bracketPositions(nextPowerOfTwo(list.length)).map((seed) => list[seed - 1] ?? null);
        for (let r = 0; entries.length > 1; r++) {
          const next: (Source | null)[] = [];
          for (let i = 0; i < entries.length; i += 2) {
            const [a, b] = [entries[i], entries[i + 1]];
            const slot = i / 2;
            if (a && b) {
              perRound.set(r, [...(perRound.get(r) ?? []), { bracket, round: r, slot, a, b }]);
              next.push({ k: "winner", tour: round.tour, bracket, round: r, slot });
            } else next.push(a ?? b); // a bye: the team goes straight on
          }
          entries = next;
        }
      });
      for (const r of [...perRound.keys()].sort((x, y) => x - y)) {
        const pending = perRound.get(r)!;
        const placed = scheduleKnockoutRound(
          pending.map((p) => ({ bracket: p.bracket, round: p.round, slot: p.slot, teamA: sourceKey(p.a), teamB: sourceKey(p.b) })),
          { fieldIds, notBefore: cursor, matchMinutes, breakMinutes },
        );
        for (const m of placed) {
          const p = pending.find((x) => x.bracket === m.bracket && x.slot === m.slot)!;
          matches.push({ tour: round.tour, stage: "knockout", laterPool: null, bracket: m.bracket, round: m.round, slot: m.slot, sourceA: p.a, sourceB: p.b, fieldId: m.fieldId, startsAt: m.startsAt, endsAt: m.endsAt });
        }
        cursor = new Date(Math.max(...placed.map((m) => m.endsAt.getTime())) + breakMinutes * MINUTE);
      }
    }
  }
  return { pools, matches };
}

// ---- resolution: who is that team now? ----

export type ResolveContext = {
  rankings: ReadonlyMap<string, readonly string[] | null>; // poolKey -> team ids best first, null while the pool is not over
  winners: ReadonlyMap<string, string | null>; // matchKey -> winning team, null while undecided
  best?: ReadonlyMap<string, readonly string[] | null>; // "tour:rank" -> the teams of that rank, best first; null while a pool of the round is not over
};

export function resolveSource(ctx: ResolveContext, s: Source): string | null {
  if (s.k === "rank") return ctx.rankings.get(poolKey(s.tour, s.pool))?.[s.rank - 1] ?? null;
  if (s.k === "best") return ctx.best?.get(`${s.tour}:${s.rank}`)?.[s.nth - 1] ?? null;
  return ctx.winners.get(matchKey(s.tour, s.bracket, s.round, s.slot)) ?? null;
}
