// Final phase: direct-elimination brackets built from the pool standings. Pure functions, no I/O.
//
// The rules of the game (documented in docs/ARCHITECTURE.md):
//  - the first N teams of every pool qualify for bracket 1 (the main bracket); with 2 brackets, every other team goes to
//    bracket 2 (the consolation bracket);
//  - seeding: by rank in the pool first, then by pool order (all the 1st of their pool, then all the 2nd...). The standard
//    bracket layout keeps seed 1 and seed 2 apart until the final;
//  - when the number of teams is not a power of two the best seeds get a bye (they skip the first round);
//  - a round is generated once the previous one is finished: the bracket is never filled with "to be determined" teams.

export type PoolRanking = { poolId: string; ranking: readonly string[] }; // team ids, best first

// One list of seeds (team ids, seed 1 first) per bracket; a bracket with fewer than 2 teams is dropped.
export function qualifiedBrackets(pools: readonly PoolRanking[], perPool: number, brackets: 1 | 2): string[][] {
  const n = Math.max(1, Math.floor(perPool));
  const order = (take: (ranking: readonly string[]) => readonly string[], rankOffset: (ranking: readonly string[]) => number) => {
    const entries: { teamId: string; rank: number; pool: number }[] = [];
    pools.forEach((pool, poolIndex) => {
      const offset = rankOffset(pool.ranking);
      take(pool.ranking).forEach((teamId, i) => entries.push({ teamId, rank: offset + i, pool: poolIndex }));
    });
    return entries.sort((a, b) => a.rank - b.rank || a.pool - b.pool).map((e) => e.teamId);
  };
  const main = order((r) => r.slice(0, n), () => 0);
  const result = [main];
  if (brackets === 2) result.push(order((r) => r.slice(n), () => n));
  return result.filter((seeds) => seeds.length >= 2);
}

// Standard seeding positions of a bracket of `size` (a power of two): [1, 8, 4, 5, 2, 7, 3, 6] for 8.
export function bracketPositions(size: number): number[] {
  let positions = [1];
  while (positions.length < size) {
    const n = positions.length;
    positions = positions.flatMap((seed) => [seed, 2 * n + 1 - seed]);
  }
  return positions;
}

const nextPowerOfTwo = (n: number) => { let size = 1; while (size < n) size *= 2; return size; };

// Team (or null = bye) in each slot of the first round.
export function firstRoundSlots(seeds: readonly string[]): (string | null)[] {
  const size = nextPowerOfTwo(seeds.length);
  return bracketPositions(size).map((seed) => seeds[seed - 1] ?? null);
}

export type PlayedKnockoutMatch = { round: number; slot: number; teamA: string; teamB: string; winner: string | null };

export type KnockoutProgress =
  | { status: "generate"; round: number; pairs: { slot: number; teamA: string; teamB: string }[] } // matches still to create for this round
  | { status: "waiting"; round: number } // the round exists but is not finished
  | { status: "complete"; champion: string };

// Where is a bracket? Reads the seeds (frozen when the bracket was created) and the matches played so far.
// `winner` is null while a match is not finished.
export function knockoutProgress(seeds: readonly string[], played: readonly PlayedKnockoutMatch[]): KnockoutProgress {
  let slots = firstRoundSlots(seeds);
  for (let round = 0; ; round++) {
    const next: (string | null)[] = [];
    const missing: { slot: number; teamA: string; teamB: string }[] = [];
    let unfinished = false;
    for (let i = 0; i < slots.length; i += 2) {
      const [a, b] = [slots[i], slots[i + 1]];
      const pair = i / 2;
      if (a === null || b === null) {
        next.push(a ?? b); // a bye: the team goes through
        continue;
      }
      const match = played.find((m) => m.round === round && m.slot === pair);
      if (!match) missing.push({ slot: pair, teamA: a, teamB: b });
      else if (match.winner === null) unfinished = true;
      next.push(match?.winner ?? null);
    }
    if (missing.length > 0) return { status: "generate", round, pairs: missing };
    if (unfinished) return { status: "waiting", round };
    if (next.length === 1) {
      const champion = next[0];
      return champion ? { status: "complete", champion } : { status: "waiting", round };
    }
    slots = next;
  }
}

// How a round is called, from the number of teams still in it.
export type KnockoutRoundName = "final" | "semi" | "quarter" | "round_of";
export function knockoutRoundName(teamsInRound: number): { name: KnockoutRoundName; of?: number } {
  if (teamsInRound <= 2) return { name: "final" };
  if (teamsInRound === 4) return { name: "semi" };
  if (teamsInRound === 8) return { name: "quarter" };
  return { name: "round_of", of: teamsInRound };
}

// Number of teams in round `round` (0 = first) of a bracket with `seedCount` teams.
export const teamsInRound = (seedCount: number, round: number) => Math.max(2, nextPowerOfTwo(seedCount) / 2 ** round);

export type RoundPair = { bracket: number; round: number; slot: number; teamA: string; teamB: string };
export type PlannedKnockout = RoundPair & { fieldId: string; startsAt: Date; endsAt: Date };

const MINUTE = 60_000;

// Puts the matches of a round on the available fields, slot after slot (match + break), from `notBefore`.
// The main bracket first. The teams of a round are all different, so a slot only has to respect the number of fields.
export function scheduleKnockoutRound(
  pairs: readonly RoundPair[],
  options: { fieldIds: readonly string[]; notBefore: Date; matchMinutes: number; breakMinutes: number },
): PlannedKnockout[] {
  if (options.fieldIds.length === 0) throw new RangeError("at least one available field is required");
  const ordered = [...pairs].sort((a, b) => a.bracket - b.bracket || a.round - b.round || a.slot - b.slot);
  const slotMs = (options.matchMinutes + options.breakMinutes) * MINUTE;
  return ordered.map((pair, index) => {
    const slotIndex = Math.floor(index / options.fieldIds.length);
    const startsAt = new Date(options.notBefore.getTime() + slotIndex * slotMs);
    return { ...pair, fieldId: options.fieldIds[index % options.fieldIds.length], startsAt, endsAt: new Date(startsAt.getTime() + options.matchMinutes * MINUTE) };
  });
}
