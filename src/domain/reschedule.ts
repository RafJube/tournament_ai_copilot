import { detectConflicts } from "./conflicts";
import { isInactiveMatch, type Match } from "./types";

// Reordering the schedule by drag and drop: the order of the list becomes the chronological order and the times are
// recalculated, so the organizer never edits a time by hand. Deterministic and pure: same input, same output.
//
// Rules
// - the matches in `order` (all "scheduled") are placed one after the other: each takes the FIRST slot, never earlier
//   than the one before it (so the list order = the chronological order), where a field is free and neither of its
//   two teams plays;
// - a match that is in progress or finished never moves, and still blocks its field and its teams;
// - cancelled matches take no slot and are left untouched; a scheduled match missing from `order` stays where it is;
// - every match keeps its own duration; slots start at the first match of the schedule, every `strideMinutes`.

const MINUTE = 60_000;
const DEFAULT_MAX_SLOTS = 2000;

// notBefore: nothing is placed before this instant (e.g. "now" when the tournament is under way); the slot grid still
// starts at the first match of the schedule.
export type RescheduleOptions = { fieldIds: readonly string[]; strideMinutes: number; maxSlots?: number; notBefore?: Date; breakMinutes?: number };

export type RescheduleResult =
  | { ok: true; matches: Match[] }
  | { ok: false; reason: "invalid_order" | "unknown_match" | "not_movable" | "no_field" | "invalid_stride" | "no_room" | "dependency" };

type Interval = readonly [number, number];
const overlaps = (list: readonly Interval[] | undefined, start: number, end: number) => (list ?? []).some(([s, e]) => s < end && start < e);

export function rescheduleInOrder(matches: readonly Match[], order: readonly string[], options: RescheduleOptions): RescheduleResult {
  if (options.fieldIds.length === 0) return { ok: false, reason: "no_field" };
  if (!Number.isFinite(options.strideMinutes) || options.strideMinutes <= 0) return { ok: false, reason: "invalid_stride" };
  if (new Set(order).size !== order.length) return { ok: false, reason: "invalid_order" };

  const byId = new Map(matches.map((m) => [m.id, m]));
  for (const id of order) {
    const match = byId.get(id);
    if (!match) return { ok: false, reason: "unknown_match" };
    if (match.status !== "scheduled") return { ok: false, reason: "not_movable" };
  }
  if (order.length === 0) return { ok: true, matches: matches.map((m) => ({ ...m })) };

  const moving = new Set(order);
  const active = matches.filter((m) => !isInactiveMatch(m));
  const origin = Math.min(...active.map((m) => m.startsAt.getTime()));
  const stride = options.strideMinutes * MINUTE;
  const maxSlots = options.maxSlots ?? DEFAULT_MAX_SLOTS;
  const breakMs = Math.max(0, options.breakMinutes ?? 0) * MINUTE;

  // what already occupies a field or a team: every active match that is not being placed
  const fieldBusy = new Map<string, Interval[]>();
  const teamBusy = new Map<string, Interval[]>();
  const occupy = (m: Match, start: number, end: number, fieldId: string | null) => {
    if (fieldId) fieldBusy.set(fieldId, [...(fieldBusy.get(fieldId) ?? []), [start, end]]);
    for (const team of new Set([m.teamA, m.teamB])) teamBusy.set(team, [...(teamBusy.get(team) ?? []), [start, end]]);
  };
  for (const m of active) if (!moving.has(m.id)) occupy(m, m.startsAt.getTime(), m.endsAt.getTime(), m.fieldId);

  const placed = new Map<string, Match>();
  let notBefore = Math.max(origin, options.notBefore?.getTime() ?? origin);
  for (const id of order) {
    const match = byId.get(id) as Match;
    const length = match.endsAt.getTime() - match.startsAt.getTime();
    // a match never starts before the matches it depends on have ended (their new place when they move too)
    const depEnd = Math.max(0, ...(match.after ?? []).map((dep) => (placed.get(dep)?.endsAt ?? byId.get(dep)?.endsAt)?.getTime() ?? 0));
    const lowest = depEnd > 0 ? Math.max(notBefore, depEnd + breakMs) : notBefore;
    const firstSlot = Math.max(0, Math.ceil((lowest - origin) / stride));
    let done = false;
    for (let slot = firstSlot; slot < firstSlot + maxSlots && !done; slot++) {
      const start = origin + slot * stride;
      const end = start + length;
      if (overlaps(teamBusy.get(match.teamA), start, end) || overlaps(teamBusy.get(match.teamB), start, end)) continue;
      const fieldId = options.fieldIds.find((f) => !overlaps(fieldBusy.get(f), start, end));
      if (fieldId === undefined) continue;
      occupy(match, start, end, fieldId);
      placed.set(id, { ...match, fieldId, startsAt: new Date(start), endsAt: new Date(end) });
      notBefore = start; // the next match never starts before this one: the list order is the chronological order
      done = true;
    }
    if (!done) return { ok: false, reason: "no_room" };
  }
  const result = matches.map((m) => placed.get(m.id) ?? { ...m });
  // moving a match must not leave a match that depends on it (or that it depends on) out of order
  const before = new Set(detectConflicts(matches).filter((c) => c.type === "dependency").map((c) => (c as { matchId: string }).matchId));
  if (detectConflicts(result).some((c) => c.type === "dependency" && !before.has(c.matchId))) return { ok: false, reason: "dependency" };
  return { ok: true, matches: result };
}

// A field becomes unavailable: the matches still to play ("scheduled") that sit on it move to an available field.
// - a match in progress or finished is NEVER touched (it stays on its field, which keeps blocking that slot);
// - cancelled matches are left alone, and so are scheduled matches on a field that is still available;
// - a moved match keeps its time when an available field is free at that time, otherwise it takes the first later
//   slot (one stride after the other) where a field is free and neither of its teams plays; never earlier;
// - each match keeps its own duration. Deterministic: matches are handled in chronological order.
export type RelocateResult =
  | { ok: true; matches: Match[]; movedIds: string[] }
  | { ok: false; reason: "no_field" | "no_room" | "invalid_stride" };

export function relocateOffFields(matches: readonly Match[], options: RescheduleOptions): RelocateResult {
  const available = new Set(options.fieldIds);
  const stray = matches
    .filter((m) => m.status === "scheduled" && m.fieldId !== null && !available.has(m.fieldId))
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id));
  if (stray.length === 0) return { ok: true, matches: matches.map((m) => ({ ...m })), movedIds: [] };
  if (options.fieldIds.length === 0) return { ok: false, reason: "no_field" };
  if (!Number.isFinite(options.strideMinutes) || options.strideMinutes <= 0) return { ok: false, reason: "invalid_stride" };

  const moving = new Set(stray.map((m) => m.id));
  const stride = options.strideMinutes * MINUTE;
  const maxSlots = options.maxSlots ?? DEFAULT_MAX_SLOTS;
  const fieldBusy = new Map<string, Interval[]>();
  const teamBusy = new Map<string, Interval[]>();
  const occupy = (m: Match, start: number, end: number, fieldId: string | null) => {
    if (fieldId) fieldBusy.set(fieldId, [...(fieldBusy.get(fieldId) ?? []), [start, end]]);
    for (const team of new Set([m.teamA, m.teamB])) teamBusy.set(team, [...(teamBusy.get(team) ?? []), [start, end]]);
  };
  for (const m of matches) if (!isInactiveMatch(m) && !moving.has(m.id)) occupy(m, m.startsAt.getTime(), m.endsAt.getTime(), m.fieldId);

  const placed = new Map<string, Match>();
  const byId = new Map(matches.map((m) => [m.id, m]));
  const breakMs = Math.max(0, options.breakMinutes ?? 0) * MINUTE;
  for (const match of stray) {
    const length = match.endsAt.getTime() - match.startsAt.getTime();
    // never before the matches it depends on have ended (their new place when they moved)
    const depEnd = Math.max(0, ...(match.after ?? []).map((dep) => (placed.get(dep)?.endsAt ?? byId.get(dep)?.endsAt)?.getTime() ?? 0));
    const earliest = depEnd > 0 ? Math.max(match.startsAt.getTime(), depEnd + breakMs) : match.startsAt.getTime();
    let done = false;
    for (let slot = Math.max(0, Math.ceil((earliest - match.startsAt.getTime()) / stride)); slot < maxSlots && !done; slot++) {
      const start = match.startsAt.getTime() + slot * stride;
      const end = start + length;
      if (slot > 0 && (overlaps(teamBusy.get(match.teamA), start, end) || overlaps(teamBusy.get(match.teamB), start, end))) continue;
      const fieldId = options.fieldIds.find((f) => !overlaps(fieldBusy.get(f), start, end));
      if (fieldId === undefined) continue;
      occupy(match, start, end, fieldId);
      placed.set(match.id, { ...match, fieldId, startsAt: new Date(start), endsAt: new Date(end) });
      done = true;
    }
    if (!done) return { ok: false, reason: "no_room" };
  }
  // the matches that depend on a moved one may now start too early: settle them (later, never earlier)
  const moved = matches.map((m) => placed.get(m.id) ?? { ...m });
  const settled = relayout(moved, { fieldIds: options.fieldIds, endOf: new Map(), baseOf: (m) => m.startsAt, breakMinutes: options.breakMinutes });
  if (!settled) return { ok: true, matches: moved, movedIds: stray.map((m) => m.id) };
  return { ok: true, matches: settled.matches, movedIds: [...new Set([...stray.map((m) => m.id), ...settled.movedIds])] };
}

// ---- natural re-layout around a late (or no longer late) match in progress ---------------------------------------------
// One algorithm for "a match in progress runs late" and for "cancel the delay":
// - the matches in progress or finished are fixed (the late one with its new end); cancelled ones are ignored;
// - the matches still to play are handled in chronological order of their BASE start (never earlier than it);
// - each takes the first moment, from its base start on, where one available field is free AND both its teams are free,
//   preferring the field it is already on, otherwise the first free available field: a delay on one field therefore
//   spreads the matches over the other fields instead of making them wait;
// - a match that is not bothered stays exactly where it is (same moment, same field).
// Deterministic. The caller checks the result and writes it in one transaction.
type Placement = { matches: Match[]; movedIds: string[] };

function relayout(
  matches: readonly Match[],
  options: { fieldIds: readonly string[]; endOf: ReadonlyMap<string, Date>; baseOf: (m: Match) => Date; breakMinutes?: number },
): Placement | null {
  // the break after a match: a field and a team stay busy for `break` more minutes (0 = back to back)
  const breakMs = Math.max(0, options.breakMinutes ?? 0) * MINUTE;
  if (options.fieldIds.length === 0) return null;
  const available = new Set(options.fieldIds);
  const fieldBusy = new Map<string, Interval[]>();
  const teamBusy = new Map<string, Interval[]>();
  const occupy = (m: Match, start: number, end: number, fieldId: string | null) => {
    if (fieldId) fieldBusy.set(fieldId, [...(fieldBusy.get(fieldId) ?? []), [start, end]]);
    for (const team of new Set([m.teamA, m.teamB])) teamBusy.set(team, [...(teamBusy.get(team) ?? []), [start, end]]);
  };
  for (const m of matches) {
    if (isInactiveMatch(m) || m.status === "scheduled") continue;
    occupy(m, m.startsAt.getTime(), (options.endOf.get(m.id) ?? m.endsAt).getTime() + breakMs, m.fieldId);
  }

  const placed = new Map<string, Match>();
  const movedIds: string[] = [];
  const sorted = matches
    .filter((m) => m.status === "scheduled")
    .sort((a, b) => options.baseOf(a).getTime() - options.baseOf(b).getTime() || a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id));
  // a match is placed after the matches it depends on (those still to play are placed first): dependencies before dependents
  const byId = new Map(matches.map((m) => [m.id, m]));
  const pendingIds = new Set(sorted.map((m) => m.id));
  const toPlay: Match[] = [];
  const queue = [...sorted];
  while (queue.length > 0) {
    const index = queue.findIndex((m) => (m.after ?? []).every((dep) => !pendingIds.has(dep) || toPlay.some((x) => x.id === dep)));
    const next = queue.splice(index === -1 ? 0 : index, 1)[0]; // a cycle cannot happen; the safety net keeps the order
    toPlay.push(next);
  }
  const endAt = new Map<string, number>(); // the end of every match still to play, once placed
  for (const m of toPlay) {
    const depEnd = Math.max(0, ...(m.after ?? []).map((dep) => endAt.get(dep) ?? (options.endOf.get(dep) ?? byId.get(dep)?.endsAt)?.getTime() ?? 0));
    const base = Math.max(options.baseOf(m).getTime(), depEnd > 0 ? depEnd + breakMs : 0);
    const length = m.endsAt.getTime() - m.startsAt.getTime();
    const teams = [...(teamBusy.get(m.teamA) ?? []), ...(teamBusy.get(m.teamB) ?? [])];
    // candidate starts: its base, then each moment something ends (on any available field, or for one of its teams)
    const ends = [...teams.map(([, end]) => end), ...options.fieldIds.flatMap((f) => (fieldBusy.get(f) ?? []).map(([, end]) => end))];
    const candidates = [...new Set([base, ...ends.filter((end) => end > base)])].sort((x, y) => x - y);
    let chosen: { start: number; fieldId: string } | null = null;
    for (const start of candidates) {
      const end = start + length + breakMs;
      if (overlaps(teams, start, end)) continue;
      const preferred = m.fieldId && available.has(m.fieldId) && !overlaps(fieldBusy.get(m.fieldId), start, end) ? m.fieldId : undefined;
      const fieldId = preferred ?? options.fieldIds.find((f) => !overlaps(fieldBusy.get(f), start, end));
      if (fieldId !== undefined) {
        chosen = { start, fieldId };
        break;
      }
    }
    if (!chosen) return null; // cannot happen with finite busy intervals; kept as a safety net
    occupy(m, chosen.start, chosen.start + length + breakMs, chosen.fieldId);
    endAt.set(m.id, chosen.start + length);
    if (chosen.start !== m.startsAt.getTime() || chosen.fieldId !== m.fieldId) {
      movedIds.push(m.id);
      placed.set(m.id, { ...m, fieldId: chosen.fieldId, startsAt: new Date(chosen.start), endsAt: new Date(chosen.start + length) });
    }
  }
  return { matches: matches.map((m) => placed.get(m.id) ?? { ...m }), movedIds };
}

export type DelayResult =
  | { ok: true; matches: Match[]; movedIds: string[] } // movedIds: the matches still to play whose moment or field changed
  | { ok: false; reason: "unknown_match" | "not_running" | "invalid_delay" | "no_field" };

// A match IN PROGRESS runs late: its end is pushed back by `minutes`; the matches still to play are re-laid out around it.
export function absorbDelay(matches: readonly Match[], lateMatchId: string, minutes: number, fieldIds: readonly string[], breakMinutes = 0): DelayResult {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) return { ok: false, reason: "invalid_delay" };
  const late = matches.find((m) => m.id === lateMatchId);
  if (!late) return { ok: false, reason: "unknown_match" };
  if (late.status !== "in_progress") return { ok: false, reason: "not_running" };
  const extended = new Date(late.endsAt.getTime() + minutes * MINUTE);
  const layout = relayout(matches, { fieldIds, endOf: new Map([[lateMatchId, extended]]), baseOf: (m) => m.startsAt, breakMinutes });
  if (!layout) return { ok: false, reason: "no_field" };
  return { ok: true, matches: layout.matches.map((m) => (m.id === lateMatchId ? { ...m, endsAt: extended } : m)), movedIds: layout.movedIds };
}

// Cancelling the delay of a match in progress: it gets its planned end back and the matches still to play are laid out
// again from their PLANNED start (the moment they had before the delay) with the same algorithm, so they come back as early
// as the matches that are still late allow, on any available field. `stillDelayed` = could not return to the planned moment.
export type RestoreResult =
  | { ok: true; matches: Match[]; items: { id: string; stillDelayed: boolean }[] }
  | { ok: false; reason: "unknown_match" | "not_delayed" | "no_field" };

export function restoreDelay(matches: readonly Match[], runningMatchId: string, fieldIds: readonly string[], breakMinutes = 0): RestoreResult {
  const late = matches.find((m) => m.id === runningMatchId);
  if (!late) return { ok: false, reason: "unknown_match" };
  if (late.status !== "in_progress" || !late.plannedEndsAt) return { ok: false, reason: "not_delayed" };
  const planned = late.plannedEndsAt;
  const layout = relayout(matches, { fieldIds, endOf: new Map([[runningMatchId, planned]]), baseOf: (m) => m.plannedStartsAt ?? m.startsAt, breakMinutes });
  if (!layout) return { ok: false, reason: "no_field" };

  // concerned: the matches that were delayed (planned slot recorded) or that move now
  const items: { id: string; stillDelayed: boolean }[] = [];
  for (const before of matches) {
    if (before.status !== "scheduled") continue;
    const after = layout.matches.find((m) => m.id === before.id)!;
    const moved = layout.movedIds.includes(before.id);
    if (!before.plannedStartsAt && !moved) continue;
    const stillDelayed = before.plannedStartsAt ? after.startsAt.getTime() > before.plannedStartsAt.getTime() : false;
    if (moved || !stillDelayed) items.push({ id: before.id, stillDelayed });
  }
  return { ok: true, matches: layout.matches.map((m) => (m.id === runningMatchId ? { ...m, endsAt: planned } : m)), items };
}

// "Regenerate what remains" (and after a forfeit): every match still to play takes the EARLIEST moment, from `notBefore`
// on, where one available field is free and both its teams are free (the break after each match respected). There is no
// slot grid: a field freed right now (a forfeited match in progress, for instance) is used right now. The matches are
// handled in their current chronological order; matches in progress or finished stay, forfeited and cancelled ones
// take no slot.
export function compactRemaining(
  matches: readonly Match[],
  options: { fieldIds: readonly string[]; notBefore: Date; breakMinutes?: number },
): { ok: true; matches: Match[]; movedIds: string[] } | { ok: false; reason: "no_field" } {
  const layout = relayout(matches, { fieldIds: options.fieldIds, endOf: new Map(), baseOf: () => options.notBefore, breakMinutes: options.breakMinutes });
  if (!layout) return { ok: false, reason: "no_field" };
  return { ok: true, matches: layout.matches, movedIds: layout.movedIds };
}
