import { describe, expect, it } from "vitest";
import { detectConflicts } from "./conflicts";
import { generateSchedule } from "./schedule";
import { rescheduleInOrder } from "./reschedule";
import type { Match } from "./types";

const at = (h: number, m = 0) => new Date(Date.UTC(2027, 5, 12, h, m));
const match = (id: string, a: string, b: string, field: string | null, start: Date, minutes = 30, status: Match["status"] = "scheduled"): Match => ({
  id, poolId: "p", fieldId: field, teamA: a, teamB: b, startsAt: start, endsAt: new Date(start.getTime() + minutes * 60_000), status,
});
const opts = { fieldIds: ["f1", "f2"], strideMinutes: 40 };

// 4 teams, one pool: round 1 (a-b, c-d), round 2 (a-c, b-d), round 3 (a-d, b-c); 2 fields, slots every 40 min
const base = () => [
  match("ab", "a", "b", "f1", at(9)), match("cd", "c", "d", "f2", at(9)),
  match("ac", "a", "c", "f1", at(9, 40)), match("bd", "b", "d", "f2", at(9, 40)),
  match("ad", "a", "d", "f1", at(10, 20)), match("bc", "b", "c", "f2", at(10, 20)),
];
const order = (r: ReturnType<typeof rescheduleInOrder>) => (r.ok ? [...r.matches].sort((x, y) => x.startsAt.getTime() - y.startsAt.getTime() || (x.fieldId ?? "").localeCompare(y.fieldId ?? "")).map((m) => m.id) : []);
const slotOf = (r: ReturnType<typeof rescheduleInOrder>, id: string) => (r.ok ? r.matches.find((m) => m.id === id) : undefined);

describe("rescheduleInOrder", () => {
  it("keeps a schedule that is already in this order, times included", () => {
    const planned = generateSchedule({
      pools: [{ poolId: "p", teamIds: ["a", "b", "c", "d"] }], fieldIds: ["f1", "f2"], startsAt: at(9), rules: { match_duration_minutes: 30, break_minutes: 10 },
    });
    const matches = planned.map((p, i): Match => ({ id: `m${i}`, poolId: p.poolId, fieldId: p.fieldId, teamA: p.teamA, teamB: p.teamB, startsAt: p.startsAt, endsAt: p.endsAt, status: "scheduled" }));
    const r = rescheduleInOrder(matches, matches.map((m) => m.id), opts);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.matches.map((m) => [m.id, m.fieldId, m.startsAt.getTime()])).toEqual(matches.map((m) => [m.id, m.fieldId, m.startsAt.getTime()]));
  });

  it("moves a match later: the others close the gap and every time is recalculated", () => {
    const r = rescheduleInOrder(base(), ["cd", "ac", "bd", "ad", "bc", "ab"], opts);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(detectConflicts(r.matches)).toEqual([]);
    expect(order(r).at(-1)).toBe("ab"); // moved to the end
    expect(slotOf(r, "cd")?.startsAt.getTime()).toBe(at(9).getTime()); // now first
  });

  it("the list order is the chronological order (never earlier than the match before it)", () => {
    const r = rescheduleInOrder(base(), ["bc", "ab", "cd", "ac", "bd", "ad"], opts);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const starts = ["bc", "ab", "cd", "ac", "bd", "ad"].map((id) => slotOf(r, id)!.startsAt.getTime());
    expect(starts).toEqual([...starts].sort((x, y) => x - y));
    expect(detectConflicts(r.matches)).toEqual([]);
  });

  it("never lets a team play twice at once: two matches of the same team go to different slots", () => {
    const r = rescheduleInOrder(base(), ["ab", "ac", "cd", "bd", "ad", "bc"], opts); // ab and ac share team a
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(slotOf(r, "ab")!.startsAt.getTime()).not.toBe(slotOf(r, "ac")!.startsAt.getTime());
    expect(detectConflicts(r.matches)).toEqual([]);
  });

  it("uses a free field in the same slot, and a later slot when no field is free", () => {
    const matches = [match("x", "a", "b", "f1", at(9)), match("y", "c", "d", "f1", at(9, 40)), match("z", "e", "f", "f1", at(10, 20))];
    const two = rescheduleInOrder(matches, ["x", "y", "z"], opts);
    expect(two.ok && [slotOf(two, "x")!.startsAt.getTime(), slotOf(two, "y")!.startsAt.getTime()]).toEqual([at(9).getTime(), at(9).getTime()]); // y joins x on field 2
    expect(two.ok && slotOf(two, "y")!.fieldId).toBe("f2");
    const one = rescheduleInOrder(matches, ["x", "y", "z"], { fieldIds: ["f1"], strideMinutes: 40 });
    expect(one.ok && [slotOf(one, "x")!.startsAt.getTime(), slotOf(one, "y")!.startsAt.getTime(), slotOf(one, "z")!.startsAt.getTime()]).toEqual([at(9).getTime(), at(9, 40).getTime(), at(10, 20).getTime()]);
  });

  it("never moves a match in progress or finished, which still blocks its field and its teams", () => {
    const matches = base();
    matches[0] = { ...matches[0], status: "done" }; // ab at 09:00 on f1
    const r = rescheduleInOrder(matches, ["cd", "ac", "bd", "ad", "bc"], opts);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const fixed = slotOf(r, "ab")!;
    expect([fixed.fieldId, fixed.startsAt.getTime()]).toEqual(["f1", at(9).getTime()]);
    expect(detectConflicts(r.matches)).toEqual([]);
    expect(slotOf(r, "ac")!.startsAt.getTime()).toBeGreaterThanOrEqual(at(9, 30).getTime()); // team a played ab until 09:30
  });

  it("keeps each match's own duration and leaves cancelled matches alone", () => {
    const matches = [match("x", "a", "b", "f1", at(9), 45), match("y", "c", "d", "f1", at(10), 20), match("k", "e", "f", "f2", at(9), 30, "cancelled")];
    const r = rescheduleInOrder(matches, ["y", "x"], opts);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const x = slotOf(r, "x")!;
    expect(x.endsAt.getTime() - x.startsAt.getTime()).toBe(45 * 60_000);
    expect(slotOf(r, "k")).toEqual(matches[2]);
  });

  it("leaves a scheduled match that is not in the order where it is", () => {
    const r = rescheduleInOrder(base(), ["ac", "bd"], opts);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(slotOf(r, "ab")).toEqual(base()[0]);
    expect(detectConflicts(r.matches)).toEqual([]);
  });

  it("refuses an unusable request", () => {
    expect(rescheduleInOrder(base(), ["ab", "ab"], opts)).toEqual({ ok: false, reason: "invalid_order" });
    expect(rescheduleInOrder(base(), ["ab", "nope"], opts)).toEqual({ ok: false, reason: "unknown_match" });
    expect(rescheduleInOrder([{ ...base()[0], status: "in_progress" }], ["ab"], opts)).toEqual({ ok: false, reason: "not_movable" });
    expect(rescheduleInOrder(base(), ["ab"], { fieldIds: [], strideMinutes: 40 })).toEqual({ ok: false, reason: "no_field" });
    expect(rescheduleInOrder(base(), ["ab"], { fieldIds: ["f1"], strideMinutes: 0 })).toEqual({ ok: false, reason: "invalid_stride" });
    expect(rescheduleInOrder(base(), ["ab"], { fieldIds: ["f1"], strideMinutes: Number.NaN })).toEqual({ ok: false, reason: "invalid_stride" });
  });

  it("says when no slot is found in a reasonable time instead of looping", () => {
    const impossible = [match("x", "a", "b", "f1", at(9), 30), match("y", "a", "b", "f2", at(9), 30, "done")];
    // y (done) occupies teams a and b for good only 30 minutes: a tiny search window cannot place x after it
    expect(rescheduleInOrder([impossible[0], { ...impossible[1], startsAt: at(9), endsAt: new Date(at(9).getTime() + 1e9) }], ["x"], { fieldIds: ["f1"], strideMinutes: 40, maxSlots: 5 })).toEqual({ ok: false, reason: "no_room" });
  });

  it("is deterministic and never mutates its input", () => {
    const input = base();
    const copy = structuredClone(input);
    const a = rescheduleInOrder(input, ["bc", "ab", "cd", "ac", "bd", "ad"], opts);
    const b = rescheduleInOrder(input, ["bc", "ab", "cd", "ac", "bd", "ad"], opts);
    expect(a).toEqual(b);
    expect(input).toEqual(copy);
  });

  it("does nothing for an empty order", () => {
    const r = rescheduleInOrder(base(), [], opts);
    expect(r.ok && r.matches).toEqual(base());
  });
});
