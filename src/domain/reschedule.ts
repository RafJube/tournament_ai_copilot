import type { Match } from "./types";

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

export type RescheduleOptions = { fieldIds: readonly string[]; strideMinutes: number; maxSlots?: number };

export type RescheduleResult =
  | { ok: true; matches: Match[] }
  | { ok: false; reason: "invalid_order" | "unknown_match" | "not_movable" | "no_field" | "invalid_stride" | "no_room" };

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
  const active = matches.filter((m) => m.status !== "cancelled");
  const origin = Math.min(...active.map((m) => m.startsAt.getTime()));
  const stride = options.strideMinutes * MINUTE;
  const maxSlots = options.maxSlots ?? DEFAULT_MAX_SLOTS;

  // what already occupies a field or a team: every active match that is not being placed
  const fieldBusy = new Map<string, Interval[]>();
  const teamBusy = new Map<string, Interval[]>();
  const occupy = (m: Match, start: number, end: number, fieldId: string | null) => {
    if (fieldId) fieldBusy.set(fieldId, [...(fieldBusy.get(fieldId) ?? []), [start, end]]);
    for (const team of new Set([m.teamA, m.teamB])) teamBusy.set(team, [...(teamBusy.get(team) ?? []), [start, end]]);
  };
  for (const m of active) if (!moving.has(m.id)) occupy(m, m.startsAt.getTime(), m.endsAt.getTime(), m.fieldId);

  const placed = new Map<string, Match>();
  let notBefore = origin;
  for (const id of order) {
    const match = byId.get(id) as Match;
    const length = match.endsAt.getTime() - match.startsAt.getTime();
    const firstSlot = Math.max(0, Math.ceil((notBefore - origin) / stride));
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
  return { ok: true, matches: matches.map((m) => placed.get(m.id) ?? { ...m }) };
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
  for (const m of matches) if (m.status !== "cancelled" && !moving.has(m.id)) occupy(m, m.startsAt.getTime(), m.endsAt.getTime(), m.fieldId);

  const placed = new Map<string, Match>();
  for (const match of stray) {
    const length = match.endsAt.getTime() - match.startsAt.getTime();
    let done = false;
    for (let slot = 0; slot < maxSlots && !done; slot++) {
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
  return { ok: true, matches: matches.map((m) => placed.get(m.id) ?? { ...m }), movedIds: stray.map((m) => m.id) };
}
