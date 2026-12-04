import { isInactiveMatch, type Match } from "./types";

export type Conflict =
  | { type: "invalid_time"; matchId: string }
  | { type: "same_team"; matchId: string }
  | { type: "field_unavailable"; matchId: string; fieldId: string }
  | { type: "field_overlap"; matchIds: [string, string]; fieldId: string }
  | { type: "team_overlap"; matchIds: [string, string]; teamId: string }
  // a match starts before a match whose result it needs has ended (a later round placed before the matches it depends on)
  | { type: "dependency"; matchId: string; dependsOn: string };

type Options = { unavailableFieldIds?: ReadonlySet<string> | readonly string[] };

// Intervals are half-open [start, end), like PostgreSQL tstzrange: back-to-back matches do not overlap.
function overlaps(a: Match, b: Match): boolean {
  return a.startsAt < b.endsAt && b.startsAt < a.endsAt;
}

const isActive = (m: Match) => !isInactiveMatch(m);

// Detect every conflict in a schedule. Cancelled matches are ignored.
export function detectConflicts(matches: readonly Match[], options: Options = {}): Conflict[] {
  const unavailable = new Set(options.unavailableFieldIds ?? []);
  const active = matches.filter(isActive);
  const conflicts: Conflict[] = [];

  for (const m of active) {
    if (!(m.endsAt > m.startsAt)) conflicts.push({ type: "invalid_time", matchId: m.id });
    if (m.teamA === m.teamB) conflicts.push({ type: "same_team", matchId: m.id });
    // a match in progress or finished stays on its field: it is history, not something to fix
    if (m.status === "scheduled" && m.fieldId && unavailable.has(m.fieldId)) {
      conflicts.push({ type: "field_unavailable", matchId: m.id, fieldId: m.fieldId });
    }
  }

  // a match of a later round never starts before the matches it depends on are over
  const byId = new Map(matches.map((m) => [m.id, m]));
  for (const m of active) {
    if (m.status !== "scheduled") continue;
    // one conflict per match (the first match it comes before), however many matches it waits for
    const early = (m.after ?? []).find((id) => { const dep = byId.get(id); return dep && !isInactiveMatch(dep) && m.startsAt < dep.endsAt; });
    if (early) conflicts.push({ type: "dependency", matchId: m.id, dependsOn: early });
  }

  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i];
      const b = active[j];
      if (!overlaps(a, b)) continue;
      if (a.fieldId && a.fieldId === b.fieldId) {
        conflicts.push({ type: "field_overlap", matchIds: [a.id, b.id], fieldId: a.fieldId });
      }
      for (const teamId of new Set([a.teamA, a.teamB])) {
        if (teamId === b.teamA || teamId === b.teamB) {
          conflicts.push({ type: "team_overlap", matchIds: [a.id, b.id], teamId });
        }
      }
    }
  }
  return conflicts;
}

// Conflicts a new or edited match would create against the existing schedule (same id = replaced).
// Used by the server to re-check before saving, and to re-check any AI-proposed change.
export function findConflictsForCandidate(
  existing: readonly Match[],
  candidate: Match,
  options: Options = {},
): Conflict[] {
  const others = existing.filter((m) => m.id !== candidate.id);
  return detectConflicts([...others, candidate], options).filter((c) =>
    "matchIds" in c ? c.matchIds.includes(candidate.id) : c.matchId === candidate.id,
  );
}
