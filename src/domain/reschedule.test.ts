import { describe, expect, it } from "vitest";
import { detectConflicts } from "./conflicts";
import { generateSchedule } from "./schedule";
import { absorbDelay, compactRemaining, relocateOffFields, rescheduleInOrder, restoreDelay } from "./reschedule";
import { matchDelayMinutes, type Match } from "./types";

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

describe("relocateOffFields (a field becomes unavailable)", () => {
  const only1 = { fieldIds: ["f1"], strideMinutes: 40 };

  it("does nothing when no scheduled match is on an unavailable field", () => {
    const r = relocateOffFields(base(), opts);
    expect(r).toMatchObject({ ok: true, movedIds: [] });
  });

  it("never touches a match in progress or finished, even on the unavailable field", () => {
    const list = base();
    list[1] = { ...list[1], status: "done" };        // cd, f2, finished
    list[3] = { ...list[3], status: "in_progress" }; // bd, f2, live
    const r = relocateOffFields(list, only1);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    for (const id of ["cd", "bd"]) {
      const before = list.find((m) => m.id === id)!;
      expect(r.matches.find((m) => m.id === id)).toEqual(before);
    }
    expect(r.movedIds).toEqual(["bc"]); // the only scheduled match on f2
  });

  it("moves a match to the other field at the same time when it is free", () => {
    // f2 unavailable; f1 is busy at 9:00, 9:40, 10:20 -> the matches of f2 must go later, on f1
    const r = relocateOffFields(base(), only1);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.movedIds).toEqual(["cd", "bd", "bc"]);
    expect(r.matches.every((m) => m.fieldId === "f1")).toBe(true);
    expect(detectConflicts(r.matches, { unavailableFieldIds: ["f2"] })).toEqual([]);
    // never earlier than the original time
    for (const id of r.movedIds) expect(r.matches.find((m) => m.id === id)!.startsAt.getTime()).toBeGreaterThanOrEqual(base().find((m) => m.id === id)!.startsAt.getTime());
  });

  it("keeps the time when a third field is free", () => {
    const r = relocateOffFields(base(), { fieldIds: ["f1", "f3"], strideMinutes: 40 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const cd = r.matches.find((m) => m.id === "cd")!;
    expect(cd.fieldId).toBe("f3");
    expect(cd.startsAt).toEqual(at(9));
  });

  it("a live match keeps blocking its slot: the moved match goes after it", () => {
    const list = [
      match("x", "a", "b", "f1", at(9), 30, "in_progress"),
      match("y", "c", "d", "f2", at(9)),
    ];
    const r = relocateOffFields(list, only1);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const y = r.matches.find((m) => m.id === "y")!;
    expect(y.fieldId).toBe("f1");
    expect(y.startsAt).toEqual(at(9, 40));
  });

  it("refuses when no field is available at all", () => {
    expect(relocateOffFields(base(), { fieldIds: [], strideMinutes: 40 })).toEqual({ ok: false, reason: "no_field" });
  });
});

describe("detectConflicts: unavailable field", () => {
  it("flags a scheduled match but not one in progress or finished", () => {
    const list = [
      match("a1", "a", "b", "f9", at(9), 30, "scheduled"),
      match("a2", "c", "d", "f9", at(10), 30, "in_progress"),
      match("a3", "e", "f", "f9", at(11), 30, "done"),
    ];
    expect(detectConflicts(list, { unavailableFieldIds: ["f9"] })).toEqual([{ type: "field_unavailable", matchId: "a1", fieldId: "f9" }]);
  });
});

describe("rescheduleInOrder with notBefore (regenerate what remains from now)", () => {
  it("places nothing before the given instant", () => {
    const list = [
      match("done", "a", "b", "f1", at(9), 30, "done"),
      match("x", "a", "c", "f1", at(9, 40)), match("y", "b", "d", "f2", at(9, 40)), match("z", "c", "d", "f1", at(10, 20)),
    ];
    const r = rescheduleInOrder(list, ["x", "y", "z"], { ...opts, notBefore: at(11, 5) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // slots are every 40 min from 9:00: 9:00, 9:40, 10:20, 11:00, 11:40 -> first slot not before 11:05 is 11:40
    for (const id of ["x", "y", "z"]) expect(r.matches.find((m) => m.id === id)!.startsAt.getTime()).toBeGreaterThanOrEqual(at(11, 5).getTime());
    expect(r.matches.find((m) => m.id === "x")!.startsAt).toEqual(at(11, 40));
    expect(r.matches.find((m) => m.id === "done")).toEqual(list[0]);
    expect(detectConflicts(r.matches)).toEqual([]);
  });
  it("a live match keeps blocking its slot and teams", () => {
    const list = [match("live", "a", "b", "f1", at(10), 30, "in_progress"), match("n", "a", "c", "f1", at(10, 40))];
    const r = rescheduleInOrder(list, ["n"], { ...opts, notBefore: at(10, 5) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(detectConflicts(r.matches)).toEqual([]);
    expect(r.matches.find((m) => m.id === "n")!.startsAt.getTime()).toBeGreaterThanOrEqual(at(10, 30).getTime());
  });
});

const FIELDS = ["f1", "f2"];

describe("absorbDelay (a match in progress runs late)", () => {
  // f1: live (9:00-9:30) then n1 (9:40) then n2 (10:20); f2: other (9:40) ; teams: live a-b, n1 a-c, n2 d-a, other e-f
  const list = () => [
    match("live", "a", "b", "f1", at(9), 30, "in_progress"),
    match("n1", "a", "c", "f1", at(9, 40)),
    match("n2", "d", "a", "f1", at(10, 20)),
    match("other", "e", "f", "f2", at(9, 40)),
    match("done", "g", "h", "f2", at(9), 30, "done"),
  ];
  const get = (r: ReturnType<typeof absorbDelay>, id: string) => {
    if (!r.ok) throw new Error("expected ok");
    return r.matches.find((m) => m.id === id)!;
  };

  it("extends the late match and leaves alone what is not bothered", () => {
    const r = absorbDelay(list(), "live", 5, FIELDS); // now ends 9:35, n1 starts 9:40: nobody is bothered
    expect(r.ok && r.movedIds).toEqual([]);
    expect(get(r, "live").endsAt).toEqual(at(9, 35));
    expect(get(r, "n1").startsAt).toEqual(at(9, 40));
  });

  it("pushes only what the delay bothers, then what that bothers in turn (natural knock-on)", () => {
    const r = absorbDelay(list(), "live", 20, FIELDS); // ends 9:50: n1 (field f1 and team a) must wait
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(get(r, "n1").startsAt).toEqual(at(9, 50));
    expect(get(r, "n1").endsAt).toEqual(at(10, 20)); // keeps its 30 minutes
    // n2 (10:20) is NOT bothered: n1 now ends exactly when it starts -> stays
    expect(get(r, "n2").startsAt).toEqual(at(10, 20));
    expect(get(r, "other").startsAt).toEqual(at(9, 40)); // another field: untouched
    expect(r.movedIds).toEqual(["n1"]);
    expect(detectConflicts(r.matches)).toEqual([]);
  });

  it("a bigger delay cascades to the next matches of the same field and teams", () => {
    const r = absorbDelay(list(), "live", 45, FIELDS); // ends 10:15: n1 -> 10:15-10:45, n2 (team a, field f1) -> 10:45
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(get(r, "n1").startsAt).toEqual(at(10, 15));
    expect(get(r, "n2").startsAt).toEqual(at(10, 45));
    expect(r.movedIds.sort()).toEqual(["n1", "n2"]);
    expect(detectConflicts(r.matches)).toEqual([]);
  });

  it("a team that is late with its match also delays its other matches on another field", () => {
    const l = [
      match("live", "a", "b", "f1", at(9), 30, "in_progress"),
      match("elsewhere", "a", "c", "f2", at(9, 40)), // team a is busy with the late match, on another field
    ];
    const r = absorbDelay(l, "live", 20, FIELDS);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(get(r, "elsewhere").startsAt).toEqual(at(9, 50));
    expect(get(r, "elsewhere").fieldId).toBe("f2"); // keeps its field
  });

  it("never touches a finished match, never moves anything earlier, never changes other statuses", () => {
    const r = absorbDelay(list(), "live", 45, FIELDS);
    if (!r.ok) throw new Error("expected ok");
    expect(r.matches.find((m) => m.id === "done")).toEqual(list().find((m) => m.id === "done"));
    for (const m of r.matches) {
      const before = list().find((x) => x.id === m.id)!;
      expect(m.startsAt.getTime()).toBeGreaterThanOrEqual(before.startsAt.getTime());
      expect(m.status).toBe(before.status);
    }
  });

  it("refuses an unknown match, a match that is not in progress and an invalid delay", () => {
    expect(absorbDelay(list(), "nope", 10, FIELDS)).toEqual({ ok: false, reason: "unknown_match" });
    expect(absorbDelay(list(), "n1", 10, FIELDS)).toEqual({ ok: false, reason: "not_running" });
    expect(absorbDelay(list(), "done", 10, FIELDS)).toEqual({ ok: false, reason: "not_running" });
    for (const bad of [0, -5, 1.5, 2000, Number.NaN]) expect(absorbDelay(list(), "live", bad, FIELDS)).toEqual({ ok: false, reason: "invalid_delay" });
  });
});

describe("matchDelayMinutes", () => {
  const planned = { plannedStartsAt: at(9, 40), plannedEndsAt: at(10, 10) };
  it("is the push of the end for a match in progress, of the start for a match to play, 0 otherwise", () => {
    expect(matchDelayMinutes({ status: "in_progress", startsAt: at(9), endsAt: at(9, 55), plannedStartsAt: at(9), plannedEndsAt: at(9, 30) })).toBe(25);
    expect(matchDelayMinutes({ status: "scheduled", startsAt: at(9, 55), endsAt: at(10, 25), ...planned })).toBe(15);
    expect(matchDelayMinutes({ status: "scheduled", startsAt: at(9, 40), endsAt: at(10, 10) })).toBe(0); // never delayed
    expect(matchDelayMinutes({ status: "done", startsAt: at(9), endsAt: at(9, 55), plannedStartsAt: at(9), plannedEndsAt: at(9, 30) })).toBe(0);
    expect(matchDelayMinutes({ status: "cancelled", startsAt: at(9, 55), endsAt: at(10, 25), ...planned })).toBe(0);
  });
});

describe("restoreDelay (cancel the delay of a match in progress)", () => {
  const delayed = () => {
    const before = [
      match("live", "a", "b", "f1", at(9), 30, "in_progress"),
      match("n1", "a", "c", "f1", at(9, 40)),
      match("n2", "d", "a", "f1", at(10, 20)),
      match("other", "e", "f", "f2", at(9, 40)),
    ];
    const r = absorbDelay(before, "live", 45, FIELDS);
    if (!r.ok) throw new Error("expected ok");
    // what the database records: the original slots of the matches that were touched
    return r.matches.map((m) => {
      const o = before.find((x) => x.id === m.id)!;
      const touched = m.startsAt.getTime() !== o.startsAt.getTime() || m.endsAt.getTime() !== o.endsAt.getTime();
      return touched ? { ...m, plannedStartsAt: o.startsAt, plannedEndsAt: o.endsAt } : m;
    });
  };

  it("gives the planned end back and puts the pushed matches back on their planned slots", () => {
    const r = restoreDelay(delayed(), "live", FIELDS);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const get = (id: string) => r.matches.find((m) => m.id === id)!;
    expect(get("live").endsAt).toEqual(at(9, 30));
    expect(get("n1").startsAt).toEqual(at(9, 40));
    expect(get("n2").startsAt).toEqual(at(10, 20));
    expect(r.items.map((i) => [i.id, i.stillDelayed]).sort()).toEqual([["n1", false], ["n2", false]]);
    expect(detectConflicts(r.matches)).toEqual([]);
  });

  it("a match that another late match still bothers stays delayed", () => {
    // another match in progress, itself late, keeps team c (a team of n1) busy until 10:25
    const withBlocker = delayed().map((m) =>
      m.id === "other" ? { ...m, teamA: "c", teamB: "z", fieldId: "f2", status: "in_progress" as const, startsAt: at(9, 10), endsAt: at(10, 25), plannedStartsAt: at(9, 10), plannedEndsAt: at(9, 40) } : m,
    );
    const r = restoreDelay(withBlocker, "live", FIELDS);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const n1 = r.matches.find((m) => m.id === "n1")!;
    expect(n1.startsAt.getTime()).toBeGreaterThanOrEqual(at(10, 25).getTime()); // still waits for the other late match
    expect(r.items.find((i) => i.id === "n1")?.stillDelayed).toBe(true);
    expect(detectConflicts(r.matches)).toEqual([]);
  });

  it("refuses a match that is not in progress or not delayed", () => {
    expect(restoreDelay(delayed(), "n1", FIELDS)).toEqual({ ok: false, reason: "not_delayed" });
    expect(restoreDelay(delayed(), "nope", FIELDS)).toEqual({ ok: false, reason: "unknown_match" });
    expect(restoreDelay([match("live", "a", "b", "f1", at(9), 30, "in_progress")], "live", FIELDS)).toEqual({ ok: false, reason: "not_delayed" });
  });
});

describe("redistribution over the fields (delay and cancel)", () => {
  it("a bothered match moves to a free field at its own time instead of waiting on its field", () => {
    const list = [
      match("live", "a", "b", "f1", at(9), 30, "in_progress"),
      match("n1", "c", "d", "f1", at(9, 40)), // field f1 is busy until 9:50 after the delay; f2 is free
    ];
    const r = absorbDelay(list, "live", 20, ["f1", "f2"]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const n1 = r.matches.find((m) => m.id === "n1")!;
    expect(n1.startsAt).toEqual(at(9, 40)); // no wait at all
    expect(n1.fieldId).toBe("f2");
    expect(r.movedIds).toEqual(["n1"]);
    expect(detectConflicts(r.matches)).toEqual([]);
  });

  it("with a single field there is nowhere to go: the match waits on it", () => {
    const list = [match("live", "a", "b", "f1", at(9), 30, "in_progress"), match("n1", "c", "d", "f1", at(9, 40))];
    const r = absorbDelay(list, "live", 20, ["f1"]);
    expect(r.ok && r.matches.find((m) => m.id === "n1")!.startsAt).toEqual(at(9, 50));
  });

  it("a match on an unavailable field is moved to an available one", () => {
    const list = [match("live", "a", "b", "f1", at(9), 30, "in_progress"), match("n1", "c", "d", "f9", at(9, 40))];
    const r = absorbDelay(list, "live", 5, ["f1", "f2"]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(["f1", "f2"]).toContain(r.matches.find((m) => m.id === "n1")!.fieldId);
  });

  it("cancelling the delay brings the matches back as early as planned, even after they were spread over the fields", () => {
    const before = [
      match("live", "a", "b", "f1", at(9), 30, "in_progress"),
      match("n1", "c", "d", "f1", at(9, 40)),
      match("n2", "e", "f", "f1", at(10, 20)),
    ];
    const delayedRun = absorbDelay(before, "live", 60, ["f1", "f2"]); // f1 busy until 10:30
    if (!delayedRun.ok) throw new Error("expected ok");
    // what the database records: original slots of the touched matches
    const recorded = delayedRun.matches.map((m) => {
      const o = before.find((x) => x.id === m.id)!;
      return m.startsAt.getTime() !== o.startsAt.getTime() || m.fieldId !== o.fieldId || m.endsAt.getTime() !== o.endsAt.getTime()
        ? { ...m, plannedStartsAt: o.startsAt, plannedEndsAt: o.endsAt }
        : m;
    });
    const restored = restoreDelay(recorded, "live", ["f1", "f2"]);
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.matches.find((m) => m.id === "live")!.endsAt).toEqual(at(9, 30));
    expect(restored.matches.find((m) => m.id === "n1")!.startsAt).toEqual(at(9, 40));
    expect(restored.matches.find((m) => m.id === "n2")!.startsAt).toEqual(at(10, 20));
    expect(restored.items.every((i) => !i.stillDelayed)).toBe(true);
    expect(detectConflicts(restored.matches)).toEqual([]);
  });

  it("refuses when no field is available", () => {
    const list = [match("live", "a", "b", "f1", at(9), 30, "in_progress")];
    expect(absorbDelay(list, "live", 10, [])).toEqual({ ok: false, reason: "no_field" });
  });
});

describe("forfeited matches take no slot", () => {
  it("do not block a field or a team: rescheduleInOrder reuses their slot", () => {
    const list = [
      match("played", "e", "f", "f2", at(9), 30, "done"), // defines the slot grid: 9:00, 9:40, 10:20...
      { ...match("forf", "a", "b", "f1", at(10), 30, "done"), forfeited: true },
      match("n", "c", "d", "f1", at(11)),
    ];
    // without the flag the finished match would block f1 from 10:00 and "n" (40 min slot at 9:40 -> 10:10) would be pushed
    const r = rescheduleInOrder(list, ["n"], { fieldIds: ["f1"], strideMinutes: 40, notBefore: at(9, 40) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.matches.find((m) => m.id === "n")!.startsAt).toEqual(at(9, 40));
    expect(detectConflicts(r.matches)).toEqual([]); // the forfeited match is ignored by the conflict detection
  });
  it("a played match still blocks its slot", () => {
    const list = [match("played", "a", "b", "f1", at(10), 30, "done"), match("n", "c", "d", "f1", at(11))];
    const r = rescheduleInOrder(list, ["n"], { fieldIds: ["f1"], strideMinutes: 40, notBefore: at(10) });
    expect(r.ok && r.matches.find((m) => m.id === "n")!.startsAt.getTime()).toBeGreaterThanOrEqual(at(10, 30).getTime());
  });
  it("the delay re-layout ignores them too", () => {
    const list = [
      match("live", "a", "b", "f1", at(9), 30, "in_progress"),
      { ...match("forf", "c", "e", "f2", at(9, 40), 30, "done"), forfeited: true },
      match("n", "c", "d", "f2", at(9, 40)),
    ];
    const r = absorbDelay(list, "live", 5, ["f1", "f2"]);
    expect(r.ok && r.matches.find((m) => m.id === "n")!.startsAt).toEqual(at(9, 40)); // not bothered by the forfeited match
  });
});

describe("compactRemaining (regenerate what remains, earliest moment, no grid)", () => {
  const f = ["f1", "f2"];

  it("a match in progress forfeited frees its field NOW: the next matches take it right away", () => {
    const list = [
      { ...match("forf", "a", "b", "f1", at(9, 40), 15, "done"), forfeited: true }, // was in progress, lost by forfeit
      match("live2", "x", "y", "f2", at(9, 40), 15, "in_progress"),
      match("n1", "c", "d", "f1", at(10, 0), 15),
      match("n2", "e", "f", "f2", at(10, 0), 15),
      match("n3", "g", "h", "f1", at(10, 20), 15),
    ];
    const r = compactRemaining(list, { fieldIds: f, notBefore: at(9, 47), breakMinutes: 5 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const get = (id: string) => r.matches.find((m) => m.id === id)!;
    expect(get("n1").startsAt).toEqual(at(9, 47)); // the free field, now (not at the next slot)
    expect(get("n1").fieldId).toBe("f1");
    expect(get("n2").startsAt).toEqual(at(10, 0)); // f2 is busy until 9:55 + the 5 minute break
    expect(get("n3").startsAt).toEqual(at(10, 7)); // f1 again as soon as n1 is over + break: earlier than 10:20
    expect(get("live2")).toEqual(list[1]);
    expect(detectConflicts(r.matches)).toEqual([]);
  });

  it("respects the break after a match, on the field and for the teams", () => {
    const list = [match("live", "a", "b", "f1", at(10, 0), 15, "in_progress"), match("n1", "a", "c", "f2", at(11)), match("n2", "d", "e", "f1", at(11))];
    const r = compactRemaining(list, { fieldIds: f, notBefore: at(10, 0), breakMinutes: 10 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.matches.find((m) => m.id === "n1")!.startsAt.getTime()).toBeGreaterThanOrEqual(at(10, 25).getTime()); // team a rests 10 minutes
    expect(r.matches.find((m) => m.id === "n2")!.startsAt.getTime()).toBeGreaterThanOrEqual(at(10, 25).getTime()); // f1 is busy until 10:15 + 10
    expect(detectConflicts(r.matches)).toEqual([]);
  });

  it("never places anything before notBefore and keeps matches finished or in progress as they are", () => {
    const list = [match("done", "a", "b", "f1", at(9), 15, "done"), match("n", "c", "d", "f1", at(9, 30))];
    const r = compactRemaining(list, { fieldIds: f, notBefore: at(9, 40) });
    expect(r.ok && r.matches.find((m) => m.id === "n")!.startsAt).toEqual(at(9, 40));
    expect(r.ok && r.matches.find((m) => m.id === "done")).toEqual(list[0]);
  });

  it("refuses when no field is available", () => {
    expect(compactRemaining([match("n", "a", "b", "f1", at(9))], { fieldIds: [], notBefore: at(9) })).toEqual({ ok: false, reason: "no_field" });
  });
});

// ---- a later round depends on the matches it needs: it never comes before they end -------------------------------------------
// round 1: two quarter-finals q1 (field f1, 9:00) and q2 (field f2, 9:00); round 2: the final f (winners of q1 and q2), after both.
describe("dependencies between matches (a later round)", () => {
  const withDeps = (finalStart: Date, extra: Partial<Match> = {}): Match[] => [
    match("q1", "a", "b", "f1", at(9)),
    match("q2", "c", "d", "f2", at(9)),
    { ...match("final", "ref:win:1", "ref:win:2", "f1", finalStart), after: ["q1", "q2"], ...extra },
  ];

  it("flags a match that starts before a match it depends on has ended", () => {
    const conflicts = detectConflicts(withDeps(at(9, 10)));
    // one conflict for the match, however many matches it waits for
    expect(conflicts.filter((c) => c.type === "dependency")).toEqual([{ type: "dependency", matchId: "final", dependsOn: "q1" }]);
    expect(detectConflicts(withDeps(at(9, 30))).filter((c) => c.type === "dependency")).toEqual([]);
  });

  it("compactRemaining never pulls the final before the matches it needs, even with a free field", () => {
    // q1 is late (10:00): the final waits for it although f2 is free from 9:30
    const matches = [match("q1", "a", "b", "f1", at(10)), match("q2", "c", "d", "f2", at(9)), { ...match("final", "ref:1", "ref:2", "f2", at(10, 40)), after: ["q1", "q2"] }];
    const r = compactRemaining(matches, { fieldIds: ["f1", "f2"], notBefore: at(8), breakMinutes: 0 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const get = (id: string) => r.matches.find((m) => m.id === id)!;
    expect(get("final").startsAt.getTime()).toBeGreaterThanOrEqual(get("q1").endsAt.getTime());
    expect(get("final").startsAt.getTime()).toBeGreaterThanOrEqual(get("q2").endsAt.getTime());
  });

  it("compactRemaining puts a dependency before its dependent even when the list has them the other way round", () => {
    // the final is listed first (it starts first in the data): it is still placed after both quarter-finals
    const matches = [{ ...match("final", "ref:1", "ref:2", "f1", at(9)), after: ["q1", "q2"] }, match("q1", "a", "b", "f1", at(9, 40)), match("q2", "c", "d", "f2", at(9, 40))];
    const r = compactRemaining(matches, { fieldIds: ["f1", "f2"], notBefore: at(8), breakMinutes: 10 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const get = (id: string) => r.matches.find((m) => m.id === id)!;
    expect(get("final").startsAt.getTime()).toBeGreaterThanOrEqual(get("q1").endsAt.getTime() + 10 * 60_000);
    expect(detectConflicts(r.matches).filter((c) => c.type === "dependency")).toEqual([]);
  });

  it("a field becomes unavailable: the match moved to later pushes its dependent after it", () => {
    // q2 sits on f2 (unavailable): it goes to f1 after q1 (9:40); the final, fixed at 9:40 on f1, must follow q2
    const matches = [match("q1", "a", "b", "f1", at(9)), match("q2", "c", "d", "f2", at(9)), { ...match("final", "ref:1", "ref:2", "f1", at(9, 40)), after: ["q1", "q2"] }];
    const r = relocateOffFields(matches, { fieldIds: ["f1"], strideMinutes: 40, breakMinutes: 10 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const get = (id: string) => r.matches.find((m) => m.id === id)!;
    expect(get("q2").fieldId).toBe("f1");
    expect(get("final").startsAt.getTime()).toBeGreaterThanOrEqual(get("q2").endsAt.getTime() + 10 * 60_000);
    expect(r.movedIds).toContain("final");
    expect(detectConflicts(r.matches, { unavailableFieldIds: ["f2"] })).toEqual([]);
  });

  it("drag and drop: a match cannot be dropped before the matches it depends on", () => {
    const matches = withDeps(at(9, 40));
    // the final is dragged to the very front: it is placed after both quarter-finals anyway or the move is refused, never before
    const r = rescheduleInOrder(matches, ["final", "q1", "q2"], { fieldIds: ["f1", "f2"], strideMinutes: 40, breakMinutes: 0 });
    if (r.ok) {
      const get = (id: string) => r.matches.find((m) => m.id === id)!;
      expect(get("final").startsAt.getTime()).toBeGreaterThanOrEqual(Math.max(get("q1").endsAt.getTime(), get("q2").endsAt.getTime()));
    } else {
      expect(r.reason).toBe("dependency");
    }
  });
});

describe("the order of the rounds comes first", () => {
  // round 1: four pool matches on two fields; round 2: one match that waits for the WHOLE first round
  const round1 = () => [
    match("p1", "a", "b", "f1", at(9)), match("p2", "c", "d", "f2", at(9)),
    match("p3", "a", "c", "f1", at(9, 40)), match("p4", "b", "d", "f2", at(9, 40)),
  ];
  const all = ["p1", "p2", "p3", "p4"];
  const second = (start: Date): Match => ({ ...match("t2", "ref:1", "ref:2", "f1", start), after: all });
  const end = (ms: Match[], ids: string[]) => Math.max(...ms.filter((m) => ids.includes(m.id)).map((m) => m.endsAt.getTime()));

  it("a field becomes unavailable: the first round takes longer and the second round follows its LAST match", () => {
    const r = relocateOffFields([...round1(), second(at(10, 20))], { fieldIds: ["f1"], strideMinutes: 40, breakMinutes: 10 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const t2 = r.matches.find((m) => m.id === "t2")!;
    // the first round now ends well after 10:20 (one field): the second round starts after that end and the break
    expect(end(r.matches, all)).toBeGreaterThan(at(11).getTime());
    expect(t2.startsAt.getTime()).toBeGreaterThanOrEqual(end(r.matches, all) + 10 * 60_000);
  });

  it("regenerate what remains: the second round starts after the end of the whole first round", () => {
    // the second round was (wrongly) placed in the middle of the first one
    const r = compactRemaining([...round1(), second(at(9, 20))], { fieldIds: ["f1", "f2"], notBefore: at(8), breakMinutes: 10 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const t2 = r.matches.find((m) => m.id === "t2")!;
    expect(t2.startsAt.getTime()).toBeGreaterThanOrEqual(end(r.matches, all) + 10 * 60_000);
  });
});
