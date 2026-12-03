import { describe, expect, it } from "vitest";
import { summarizeFormat } from "./formatSummary";

const at = (h: number, m = 0) => new Date(Date.UTC(2027, 5, 12, h, m));
const rules = { pool_count: 2, match_duration_minutes: 30, break_minutes: 10, scoring: { type: "sets", sets_to_win: 2, points_per_set: 25 } };
const base = { rules, poolsCreated: 2, acceptedTeams: 8, capacity: 12, availableFields: 2 };

describe("summarizeFormat", () => {
  it("reports the resolved rules and the real numbers", () => {
    const s = summarizeFormat({ ...base, matches: [{ startsAt: at(9), endsAt: at(9, 30), status: "scheduled" }, { startsAt: at(10), endsAt: at(10, 30), status: "scheduled" }] });
    expect(s).toMatchObject({
      poolCount: 2, poolsCreated: 2, matchDurationMinutes: 30, breakMinutes: 10,
      scoring: { setsToWin: 2, pointsPerSet: 25, pointsToWin: undefined },
      acceptedTeams: 8, capacity: 12, availableFields: 2, scheduledMatches: 2, scheduleMinutes: 90,
    });
  });
  it("has no schedule length without matches and ignores cancelled ones", () => {
    expect(summarizeFormat({ ...base, matches: [] })).toMatchObject({ scheduledMatches: 0, scheduleMinutes: null });
    const only = summarizeFormat({ ...base, matches: [{ startsAt: at(9), endsAt: at(10), status: "cancelled" }] });
    expect(only).toMatchObject({ scheduledMatches: 0, scheduleMinutes: null });
  });
  it("tolerates rules without a scoring block or with odd values", () => {
    const { scoring: _s, ...noScoring } = rules;
    void _s;
    expect(summarizeFormat({ ...base, rules: noScoring, matches: [] }).scoring).toEqual({ setsToWin: undefined, pointsPerSet: undefined, pointsToWin: undefined });
    expect(summarizeFormat({ ...base, rules: { ...rules, scoring: { sets_to_win: "2", points_to_win: NaN } }, matches: [] }).scoring).toEqual({ setsToWin: undefined, pointsPerSet: undefined, pointsToWin: undefined });
  });
  it("keeps a null capacity", () => {
    expect(summarizeFormat({ ...base, capacity: null, matches: [] }).capacity).toBeNull();
  });
});
