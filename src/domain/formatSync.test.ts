import { describe, expect, it } from "vitest";
import { generateSchedule } from "./schedule";
import { compareFormatWithPlanning, effectivePoolCount, inferScheduleTiming } from "./formatSync";

const at = (h: number, m = 0) => new Date(Date.UTC(2027, 5, 12, h, m));
const match = (start: Date, minutes: number, status: "scheduled" | "cancelled" | "in_progress" | "done" = "scheduled") => ({
  startsAt: start,
  endsAt: new Date(start.getTime() + minutes * 60_000),
  status,
});

describe("effectivePoolCount", () => {
  it("keeps the requested count when every pool can have 2 teams", () => {
    expect(effectivePoolCount(4, 16)).toBe(4);
    expect(effectivePoolCount(4, 8)).toBe(4);
  });
  it("caps it so that every pool keeps at least 2 teams", () => {
    expect(effectivePoolCount(4, 5)).toBe(2);
    expect(effectivePoolCount(8, 3)).toBe(1);
    expect(effectivePoolCount(4, 2)).toBe(1);
  });
  it("returns null when there is nothing to plan or the request is unusable", () => {
    expect(effectivePoolCount(4, 1)).toBeNull();
    expect(effectivePoolCount(4, 0)).toBeNull();
    expect(effectivePoolCount(0, 8)).toBeNull();
    expect(effectivePoolCount(2.5, 8)).toBeNull();
    expect(effectivePoolCount(2, 5.5)).toBeNull();
  });
});

describe("inferScheduleTiming", () => {
  it("reads the match length and the slot length from a generated schedule", () => {
    const planned = generateSchedule({
      pools: [{ poolId: "p1", teamIds: ["a", "b", "c", "d"] }],
      fieldIds: ["f1"],
      startsAt: at(9),
      rules: { match_duration_minutes: 45, break_minutes: 15 },
    }).map((p) => ({ startsAt: p.startsAt, endsAt: p.endsAt, status: "scheduled" as const }));
    expect(inferScheduleTiming(planned)).toEqual({ durationMinutes: 45, slotMinutes: 60 });
  });
  it("ignores cancelled matches, picks the most common length and the smallest gap", () => {
    const matches = [match(at(9), 45), match(at(10), 45), match(at(11, 30), 45), match(at(9), 30, "cancelled"), match(at(13), 20)];
    expect(inferScheduleTiming(matches)).toEqual({ durationMinutes: 45, slotMinutes: 60 });
  });
  it("has no slot length with a single start time, and no timing without matches", () => {
    expect(inferScheduleTiming([match(at(9), 45), match(at(9), 45)])).toEqual({ durationMinutes: 45, slotMinutes: null });
    expect(inferScheduleTiming([])).toBeNull();
    expect(inferScheduleTiming([match(at(9), 45, "cancelled")])).toBeNull();
  });
});

describe("compareFormatWithPlanning", () => {
  const rules = { pool_count: 4, match_duration_minutes: 45, break_minutes: 15 };
  const planned = [match(at(9), 45), match(at(10), 45), match(at(11), 45)];

  it("reports nothing when pools and schedule follow the format", () => {
    expect(compareFormatWithPlanning({ rules, acceptedTeams: 16, poolCount: 4, matches: planned })).toEqual([]);
  });
  it("does not compare match and break lengths once matches are under way (the schedule has been re-laid out)", () => {
    // start times shifted by delays: the smallest gap would read back as a wrong break
    const replanned = [match(at(9), 45, "done"), match(at(9, 5), 45, "in_progress"), match(at(10, 10), 30)];
    expect(compareFormatWithPlanning({ rules, acceptedTeams: 16, poolCount: 4, matches: replanned })).toEqual([]);
    // pools are still compared
    expect(compareFormatWithPlanning({ rules, acceptedTeams: 16, poolCount: 3, matches: replanned })).toEqual([{ kind: "pools_differ", expected: 4, actual: 3 }]);
  });
  it("reports missing pools and a missing schedule", () => {
    expect(compareFormatWithPlanning({ rules, acceptedTeams: 16, poolCount: 0, matches: [] })).toEqual([
      { kind: "pools_missing", expected: 4 },
      { kind: "schedule_missing" },
    ]);
  });
  it("reports a different number of pools, using the capped count when few teams are accepted", () => {
    expect(compareFormatWithPlanning({ rules, acceptedTeams: 16, poolCount: 3, matches: planned })).toContainEqual({ kind: "pools_differ", expected: 4, actual: 3 });
    // 5 accepted teams: only 2 pools are expected, so 2 pools are in line
    expect(compareFormatWithPlanning({ rules, acceptedTeams: 5, poolCount: 2, matches: planned })).toEqual([]);
  });
  it("reports a different match length or break", () => {
    const long = [match(at(9), 60), match(at(10, 15), 60)];
    const issues = compareFormatWithPlanning({ rules, acceptedTeams: 16, poolCount: 4, matches: long });
    expect(issues).toContainEqual({ kind: "duration_differs", expected: 45, actual: 60 });
    const tight = [match(at(9), 45), match(at(9, 50), 45)];
    expect(compareFormatWithPlanning({ rules, acceptedTeams: 16, poolCount: 4, matches: tight })).toContainEqual({ kind: "break_differs", expected: 15, actual: 5 });
  });
  it("has nothing to compare with fewer than 2 accepted teams", () => {
    expect(compareFormatWithPlanning({ rules, acceptedTeams: 1, poolCount: 0, matches: [] })).toEqual([]);
  });
});
