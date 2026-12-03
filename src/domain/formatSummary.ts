import type { Rules } from "./rules";
import type { MatchStatus } from "./types";

// Plain-language synthesis of the format that applies to a tournament, built from the resolved rules and what
// actually exists (pools, schedule). Pure: the screens only display it.

type SummaryMatch = { startsAt: Date; endsAt: Date; status: MatchStatus };

export type FormatSummaryData = {
  poolCount: number; // wanted by the rules
  poolsCreated: number;
  matchDurationMinutes: number;
  breakMinutes: number;
  scoring: { setsToWin?: number; pointsPerSet?: number; pointsToWin?: number };
  acceptedTeams: number;
  capacity: number | null;
  availableFields: number;
  scheduledMatches: number;
  scheduleMinutes: number | null; // first start to last end, null without matches
};

const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

export function summarizeFormat(input: {
  rules: Pick<Rules, "pool_count" | "match_duration_minutes" | "break_minutes"> & { scoring?: unknown };
  poolsCreated: number;
  acceptedTeams: number;
  capacity: number | null;
  availableFields: number;
  matches: readonly SummaryMatch[];
}): FormatSummaryData {
  const scoring = typeof input.rules.scoring === "object" && input.rules.scoring !== null ? (input.rules.scoring as Record<string, unknown>) : {};
  const active = input.matches.filter((m) => m.status !== "cancelled");
  let scheduleMinutes: number | null = null;
  if (active.length > 0) {
    const first = Math.min(...active.map((m) => m.startsAt.getTime()));
    const last = Math.max(...active.map((m) => m.endsAt.getTime()));
    scheduleMinutes = Math.round((last - first) / 60_000);
  }
  return {
    poolCount: input.rules.pool_count,
    poolsCreated: input.poolsCreated,
    matchDurationMinutes: input.rules.match_duration_minutes,
    breakMinutes: input.rules.break_minutes,
    scoring: { setsToWin: num(scoring.sets_to_win), pointsPerSet: num(scoring.points_per_set), pointsToWin: num(scoring.points_to_win) },
    acceptedTeams: input.acceptedTeams,
    capacity: input.capacity,
    availableFields: input.availableFields,
    scheduledMatches: active.length,
    scheduleMinutes,
  };
}
