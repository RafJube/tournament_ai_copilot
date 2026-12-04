import { isInactiveMatch, isUnknownTeam, type Match } from "./types";

// A match can be started from the Planning when it is the NEXT one on its field: nothing is in progress on that field,
// the match before it on the field is finished (a cancelled or forfeited one does not count), and neither of its two
// teams is playing another match right now.
export function canStartMatch(matches: readonly Match[], matchId: string): boolean {
  const match = matches.find((m) => m.id === matchId);
  if (!match || match.status !== "scheduled" || !match.fieldId) return false;
  // both teams must be known (a match of a later round waits for the pools / matches it depends on)
  if (isUnknownTeam(match.teamA) || isUnknownTeam(match.teamB)) return false;

  const others = matches.filter((m) => m.id !== matchId && !isInactiveMatch(m));
  // nothing in progress on the field, nobody of these teams playing
  if (others.some((m) => m.status === "in_progress" && (m.fieldId === match.fieldId || [m.teamA, m.teamB].some((t) => t === match.teamA || t === match.teamB)))) return false;

  // the previous match on the field (the last one that starts before this one): it must be finished
  const previous = others
    .filter((m) => m.fieldId === match.fieldId && m.startsAt.getTime() < match.startsAt.getTime())
    .sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime())[0];
  return !previous || previous.status === "done";
}
