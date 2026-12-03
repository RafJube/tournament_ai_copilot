import "server-only";
import { compactRemaining, detectConflicts, resolveRules, type Match } from "@/domain";
import { toDomainMatch, type PlanningContext } from "./load";

export type RegenerationItem = { match_id: string; field_id: string | null; starts_at: string; ends_at: string };
// endBefore / endAfter: the end of the last match (not cancelled, not forfeited) before and after: the time gained is the difference
export type Regeneration =
  | { ok: true; items: RegenerationItem[]; endBefore: Date | null; endAfter: Date | null }
  | { ok: false; failure: "rulesInvalid" | "noField" | "noRoom" | "conflict" };

const lastEnd = (list: readonly Match[]): Date | null => {
  const ends = list.filter((m) => m.status !== "cancelled" && !m.forfeited).map((m) => m.endsAt.getTime());
  return ends.length === 0 ? null : new Date(Math.max(...ends));
};

// Lays out the matches still to play again (each lasting the sport's standard duration), each at the earliest moment from NOW on the available fields, around the matches in progress or
// finished (which stay as they are) and ignoring matches lost by forfeit (never played: they take no slot).
// `restoreMatchIds`: matches that are about to become "to play" again (cancelled forfeit): they are placed like the others
// and always returned, even when their time does not change, because they have no field yet.
// Pure computation on the loaded planning: the caller writes the items (apply_schedule or cancel_forfeit).
export function planRegeneration(planning: PlanningContext, options: { restoreMatchIds?: ReadonlySet<string>; now?: Date } = {}): Regeneration {
  const { tournament, fields, matches } = planning;
  if (!tournament) return { ok: false, failure: "rulesInvalid" };
  let rules;
  try {
    rules = resolveRules(tournament.disciplineRules, tournament.rules);
  } catch {
    return { ok: false, failure: "rulesInvalid" };
  }
  const restore = options.restoreMatchIds ?? new Set<string>();
  const standard = rules.match_duration_minutes * 60_000;
  const original: Match[] = matches.map(toDomainMatch);
  const current: Match[] = matches.map((row) => {
    const m = toDomainMatch(row);
    const next: Match = restore.has(row.id) ? { ...m, status: "scheduled", forfeited: false, fieldId: null } : m;
    // a match still to play lasts what the sport's rules say: a stretched duration left by a delay (a match that was in
    // progress and was restored, for instance) would block a field for hours and push everything onto the other fields
    return next.status === "scheduled" ? { ...next, endsAt: new Date(next.startsAt.getTime() + standard) } : next;
  });
  const order = current
    .filter((m) => m.status === "scheduled")
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id))
    .map((m) => m.id);
  const endBefore = lastEnd(original);
  if (order.length === 0) return { ok: true, items: [], endBefore, endAfter: endBefore };

  const fieldIds = fields.filter((f) => f.is_available).map((f) => f.id);
  // from now, rounded up to the next minute (a freed field is used right away)
  const now = options.now ?? new Date();
  const notBefore = new Date(Math.ceil(now.getTime() / 60_000) * 60_000);
  const result = compactRemaining(current, { fieldIds, notBefore, breakMinutes: rules.break_minutes });
  if (!result.ok) return { ok: false, failure: "noField" };

  const moved = new Set(order);
  const unavailable = fields.filter((f) => !f.is_available).map((f) => f.id);
  const problems = detectConflicts(result.matches, { unavailableFieldIds: unavailable }).filter((c) =>
    "matchIds" in c ? c.matchIds.some((id) => moved.has(id)) : moved.has(c.matchId),
  );
  if (problems.length > 0) return { ok: false, failure: "conflict" };

  // compare with what is stored (a normalised duration counts as a change)
  const before = new Map(original.map((m) => [m.id, m]));
  const items = result.matches
    .filter((m) => {
      if (!moved.has(m.id)) return false;
      const old = before.get(m.id);
      return restore.has(m.id) || (old && (old.fieldId !== m.fieldId || old.startsAt.getTime() !== m.startsAt.getTime() || old.endsAt.getTime() !== m.endsAt.getTime()));
    })
    .map((m) => ({ match_id: m.id, field_id: m.fieldId, starts_at: m.startsAt.toISOString(), ends_at: m.endsAt.toISOString() }));
  const endAfter = lastEnd(result.matches);
  return { ok: true, items, endBefore, endAfter };
}
