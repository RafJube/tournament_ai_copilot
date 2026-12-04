// Pure domain types: no dependency on Supabase, Next.js or any AI service.

export type MatchStatus = "scheduled" | "in_progress" | "done" | "cancelled";

export type Match = {
  id: string;
  poolId: string | null;
  fieldId: string | null;
  teamA: string;
  teamB: string;
  startsAt: Date;
  endsAt: Date;
  status: MatchStatus;
  // original slot of a match that a delay touched (null/absent = never delayed)
  plannedStartsAt?: Date | null;
  plannedEndsAt?: Date | null;
  // a match lost by forfeit is never played: it takes no slot (field or teams), like a cancelled one
  forfeited?: boolean;
  // the matches whose result this one needs (a match of a later round: the matches of the pools or brackets its teams come
  // from): it cannot start before they end
  after?: readonly string[];
};

export const isInactiveMatch = (m: Pick<Match, "status" | "forfeited">): boolean => m.status === "cancelled" || m.forfeited === true;

export type Pair = readonly [string, string];

// Minutes of delay of a match: a match in progress -> how much its end was pushed back; a match still to play -> how much
// its start was pushed back. 0 when it was never delayed, or when it is finished or cancelled.
export function matchDelayMinutes(m: Pick<Match, "status" | "startsAt" | "endsAt" | "plannedStartsAt" | "plannedEndsAt">): number {
  const minutes = (later: Date, earlier: Date) => Math.round((later.getTime() - earlier.getTime()) / 60_000);
  if (m.status === "in_progress" && m.plannedEndsAt) return Math.max(0, minutes(m.endsAt, m.plannedEndsAt));
  if (m.status === "scheduled" && m.plannedStartsAt) return Math.max(0, minutes(m.startsAt, m.plannedStartsAt));
  return 0;
}

// A match in progress or finished is frozen: its teams, pool, field and times can no longer change.
export const isStartedMatch = (status: string): boolean => status === "in_progress" || status === "done";

// A team not known yet is stood in for by its source ("ref:rank:1:0:2", see organizer/load.ts): such a match cannot start.
export const isUnknownTeam = (teamId: string): boolean => teamId.startsWith("ref:");
