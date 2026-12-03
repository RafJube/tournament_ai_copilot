import { generateRoundRobin } from "./roundRobin";
import type { Rules } from "./rules";
import type { Pair } from "./types";

export type SchedulePool = { poolId: string; teamIds: readonly string[] };

export type PlannedMatch = {
  poolId: string;
  fieldId: string;
  teamA: string;
  teamB: string;
  startsAt: Date;
  endsAt: Date;
};

type Input = {
  pools: readonly SchedulePool[];
  fieldIds: readonly string[]; // only available fields
  startsAt: Date;
  rules: Pick<Rules, "match_duration_minutes" | "break_minutes">;
};

const MINUTE = 60_000;

// Baseline planner: round-robin inside each pool, matches placed in fixed slots
// (duration + break) over the available fields. Greedy and deterministic: same input => same output.
// Guarantees: no field overlap, no team playing twice in the same slot.
export function generateSchedule({ pools, fieldIds, startsAt, rules }: Input): PlannedMatch[] {
  if (fieldIds.length === 0) throw new RangeError("at least one available field is required");

  // order: round 1 of every pool, then round 2 of every pool, ...
  const perPoolRounds = pools.map((p) => ({ poolId: p.poolId, rounds: generateRoundRobin(p.teamIds) }));
  const maxRounds = Math.max(0, ...perPoolRounds.map((p) => p.rounds.length));
  const queue: { poolId: string; pair: Pair }[] = [];
  for (let r = 0; r < maxRounds; r++) {
    for (const p of perPoolRounds) {
      for (const pair of p.rounds[r] ?? []) queue.push({ poolId: p.poolId, pair });
    }
  }

  const slotMs = (rules.match_duration_minutes + rules.break_minutes) * MINUTE;
  const durationMs = rules.match_duration_minutes * MINUTE;
  const planned: PlannedMatch[] = [];
  let remaining = queue;

  for (let slot = 0; remaining.length > 0; slot++) {
    const slotStart = new Date(startsAt.getTime() + slot * slotMs);
    const slotEnd = new Date(slotStart.getTime() + durationMs);
    const busyTeams = new Set<string>();
    const left: typeof remaining = [];
    let usedFields = 0;

    for (const item of remaining) {
      const [a, b] = item.pair;
      if (usedFields < fieldIds.length && !busyTeams.has(a) && !busyTeams.has(b)) {
        planned.push({
          poolId: item.poolId,
          fieldId: fieldIds[usedFields++],
          teamA: a,
          teamB: b,
          startsAt: slotStart,
          endsAt: slotEnd,
        });
        busyTeams.add(a);
        busyTeams.add(b);
      } else {
        left.push(item);
      }
    }
    remaining = left;
  }
  return planned;
}
