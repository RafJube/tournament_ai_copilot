import type { MatchStatus } from "./types";

// Is the planning (pools + schedule) in line with the chosen format? Pure functions, shown to the organizer;
// nothing here changes any data.

// A pool needs at least 2 teams: the pool count asked by the format is capped by the teams actually accepted.
// null = fewer than 2 accepted teams (nothing to plan) or an unusable request.
export function effectivePoolCount(requested: number, acceptedTeams: number): number | null {
  if (!Number.isInteger(requested) || requested < 1) return null;
  if (!Number.isInteger(acceptedTeams) || acceptedTeams < 2) return null;
  return Math.max(1, Math.min(requested, Math.floor(acceptedTeams / 2)));
}

type TimedMatch = { startsAt: Date; endsAt: Date; status: MatchStatus };
export type ScheduleTiming = { durationMinutes: number; slotMinutes: number | null };

const MINUTE = 60_000;

// Match length and slot length (match + break) as they are in the generated schedule: the most common duration
// and the smallest positive gap between two start times. Cancelled matches are ignored.
export function inferScheduleTiming(matches: readonly TimedMatch[]): ScheduleTiming | null {
  const active = matches.filter((m) => m.status !== "cancelled");
  if (active.length === 0) return null;

  const counts = new Map<number, number>();
  for (const m of active) {
    const minutes = Math.round((m.endsAt.getTime() - m.startsAt.getTime()) / MINUTE);
    counts.set(minutes, (counts.get(minutes) ?? 0) + 1);
  }
  const durationMinutes = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];

  const starts = [...new Set(active.map((m) => m.startsAt.getTime()))].sort((a, b) => a - b);
  let smallest: number | null = null;
  for (let i = 1; i < starts.length; i++) {
    const gap = Math.round((starts[i] - starts[i - 1]) / MINUTE);
    if (gap > 0 && (smallest === null || gap < smallest)) smallest = gap;
  }
  return { durationMinutes, slotMinutes: smallest };
}

export type SyncIssue =
  | { kind: "pools_missing"; expected: number }
  | { kind: "pools_differ"; expected: number; actual: number }
  | { kind: "schedule_missing" }
  | { kind: "duration_differs"; expected: number; actual: number }
  | { kind: "break_differs"; expected: number; actual: number };

type SyncInput = {
  rules: { pool_count: number; match_duration_minutes: number; break_minutes: number };
  acceptedTeams: number;
  poolCount: number; // pools that exist
  matches: readonly TimedMatch[];
};

// Differences between the chosen format and what exists. An empty list = in line.
// With fewer than 2 accepted teams there is nothing to compare: no issue is reported.
export function compareFormatWithPlanning(input: SyncInput): SyncIssue[] {
  const expectedPools = effectivePoolCount(input.rules.pool_count, input.acceptedTeams);
  if (expectedPools === null) return [];

  const issues: SyncIssue[] = [];
  if (input.poolCount === 0) issues.push({ kind: "pools_missing", expected: expectedPools });
  else if (input.poolCount !== expectedPools) issues.push({ kind: "pools_differ", expected: expectedPools, actual: input.poolCount });

  const timing = inferScheduleTiming(input.matches);
  if (!timing) {
    issues.push({ kind: "schedule_missing" });
    return issues;
  }
  // once matches have been played or are under way the schedule has been re-laid out (delays, forfeits, regeneration):
  // the match and break lengths can no longer be read back from the start times, so they are not compared
  if (input.matches.some((m) => m.status === "in_progress" || m.status === "done")) return issues;
  if (timing.durationMinutes !== input.rules.match_duration_minutes) {
    issues.push({ kind: "duration_differs", expected: input.rules.match_duration_minutes, actual: timing.durationMinutes });
  }
  if (timing.slotMinutes !== null) {
    const actualBreak = timing.slotMinutes - timing.durationMinutes;
    if (actualBreak !== input.rules.break_minutes) issues.push({ kind: "break_differs", expected: input.rules.break_minutes, actual: actualBreak });
  }
  return issues;
}
