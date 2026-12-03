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
};

export type Pair = readonly [string, string];

// A match in progress or finished is frozen: its teams, pool, field and times can no longer change.
export const isStartedMatch = (status: string): boolean => status === "in_progress" || status === "done";
