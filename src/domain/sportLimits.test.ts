import { describe, expect, it } from "vitest";
import { checkWithinLimits, ruleLimitsSchema, validateSportRules } from "./sportLimits";

const volley = {
  match_duration_minutes: 45,
  break_minutes: 15,
  scoring: { type: "sets", sets_to_win: 2, points_per_set: 25 },
};
const limits = {
  match_duration_minutes: { min: 20, max: 90 },
  "scoring.sets_to_win": { min: 1, max: 3 },
  pool_count: { min: 1, max: 8 },
};

describe("ruleLimitsSchema", () => {
  it("accepts ranges and one-sided limits", () => {
    expect(ruleLimitsSchema.safeParse(limits).success).toBe(true);
    expect(ruleLimitsSchema.safeParse({ break_minutes: { min: 5 }, pool_count: { max: 4 } }).success).toBe(true);
    expect(ruleLimitsSchema.safeParse({}).success).toBe(true);
  });
  it.each([
    ["min above max", { pool_count: { min: 5, max: 2 } }],
    ["empty limit", { pool_count: {} }],
    ["unknown property", { pool_count: { min: 1, step: 2 } }],
    ["not a number", { pool_count: { min: "1" } }],
    ["bad key (uppercase)", { PoolCount: { min: 1 } }],
    ["bad key (injection)", { "a.b'; drop": { min: 1 } }],
    ["bad key (trailing dot)", { "scoring.": { min: 1 } }],
    ["array instead of object", [] as unknown],
  ])("rejects %s", (_label, value) => {
    expect(ruleLimitsSchema.safeParse(value).success).toBe(false);
  });
  it("caps the number of limits", () => {
    const many = Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`k${i}`, { min: 0 }]));
    expect(ruleLimitsSchema.safeParse(many).success).toBe(false);
  });
});

describe("checkWithinLimits", () => {
  it("returns nothing when every limited value is in range (bounds included)", () => {
    expect(checkWithinLimits({ ...volley, pool_count: 8 }, limits)).toEqual([]);
    expect(checkWithinLimits({ match_duration_minutes: 20 }, limits)).toEqual([]);
  });
  it("reports values outside the range, with the nested path", () => {
    const rules = { match_duration_minutes: 100, scoring: { sets_to_win: 5 } };
    expect(checkWithinLimits(rules, limits)).toEqual([
      { key: "match_duration_minutes", value: 100, min: 20, max: 90 },
      { key: "scoring.sets_to_win", value: 5, min: 1, max: 3 },
    ]);
  });
  it("ignores settings that are absent but flags non-numeric ones", () => {
    expect(checkWithinLimits({}, limits)).toEqual([]);
    expect(checkWithinLimits({ pool_count: "3" }, limits)).toEqual([{ key: "pool_count", value: null, min: 1, max: 8 }]);
    expect(checkWithinLimits({ scoring: "sets" }, limits)).toEqual([]);
  });
  it("handles one-sided limits", () => {
    expect(checkWithinLimits({ break_minutes: 2 }, { break_minutes: { min: 5 } })).toHaveLength(1);
    expect(checkWithinLimits({ break_minutes: 500 }, { break_minutes: { min: 5 } })).toEqual([]);
  });
});

describe("validateSportRules", () => {
  it("accepts defaults that respect their limits", () => {
    const r = validateSportRules(volley, limits);
    expect(r).toEqual({ ok: true, limits });
  });
  it("rejects defaults the schedule engine could not use", () => {
    expect(validateSportRules({ break_minutes: 5 }, {})).toEqual({ ok: false, issue: "defaults_invalid" });
    expect(validateSportRules("nope", {})).toEqual({ ok: false, issue: "defaults_invalid" });
    expect(validateSportRules({ match_duration_minutes: 0 }, {})).toEqual({ ok: false, issue: "defaults_invalid" });
  });
  it("rejects malformed limits", () => {
    expect(validateSportRules(volley, { pool_count: { min: 3, max: 1 } })).toEqual({ ok: false, issue: "limits_invalid" });
  });
  it("rejects defaults outside their own limits and says which", () => {
    const r = validateSportRules({ ...volley, match_duration_minutes: 120 }, limits);
    expect(r).toEqual({
      ok: false,
      issue: "defaults_out_of_limits",
      violations: [{ key: "match_duration_minutes", value: 120, min: 20, max: 90 }],
    });
  });
  it("evaluates the defaults the engine would actually apply (pool_count defaults to 1)", () => {
    expect(validateSportRules(volley, { pool_count: { min: 2 } })).toMatchObject({ ok: false, issue: "defaults_out_of_limits" });
  });
  it("refuses a tie-breaker the sport cannot compute from what it records", () => {
    const sets = (track: boolean, tiebreakers: string[]) => ({
      ...volley,
      scoring: { type: "sets", ...(track ? { track_set_points: true } : {}) },
      standings: { win: 3, draw: 0, loss: 0, tiebreakers },
    });
    expect(validateSportRules(sets(false, ["head_to_head", "set_difference", "point_difference"]), limits)).toEqual({ ok: false, issue: "tiebreakers_unsupported" });
    expect(validateSportRules(sets(true, ["head_to_head", "set_ratio", "point_ratio"]), limits)).toMatchObject({ ok: true });
    expect(validateSportRules(sets(true, ["goal_difference"]), limits)).toEqual({ ok: false, issue: "tiebreakers_unsupported" });
    expect(validateSportRules(sets(true, ["nonsense"]), limits)).toEqual({ ok: false, issue: "tiebreakers_unsupported" });
  });
  it("checks the overall ranking criteria against what the sport records", () => {
    const withOverall = (type: string, overall: string[], track = false) => ({
      ...volley,
      scoring: { type, ...(track ? { track_set_points: true } : {}) },
      standings: { win: 3, draw: 0, loss: 0, tiebreakers: ["head_to_head"], overall_ranking: overall },
    });
    expect(validateSportRules(withOverall("sets", ["points", "set_difference", "point_difference"], true), limits)).toMatchObject({ ok: true });
    expect(validateSportRules(withOverall("sets", ["points", "point_difference"], false), limits)).toEqual({ ok: false, issue: "overall_invalid" });
    expect(validateSportRules(withOverall("sets", ["points", "goal_difference"], true), limits)).toEqual({ ok: false, issue: "overall_invalid" });
    expect(validateSportRules(withOverall("score", ["points", "set_difference"]), limits)).toEqual({ ok: false, issue: "overall_invalid" });
    expect(validateSportRules(withOverall("score", ["points", "goal_difference", "point_difference"]), limits)).toMatchObject({ ok: true });
    expect(validateSportRules(withOverall("score", []), limits)).toEqual({ ok: false, issue: "overall_invalid" });
    expect(validateSportRules(withOverall("score", ["nonsense"]), limits)).toEqual({ ok: false, issue: "overall_invalid" });
  });
});
