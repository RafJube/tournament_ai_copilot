import { describe, expect, it } from "vitest";
import { dealIntoPools, effectiveRounds, isBracketSize, qualifiedSeeds, roundPoolName, validateRounds } from "./rounds";

describe("effectiveRounds", () => {
  it("is one round of pools by default, and when the count is unknown", () => {
    expect(effectiveRounds(undefined, 3)).toEqual([{ tour: 1, type: "pools", pools: 3, qualifiers: 2, brackets: 1, size: null }]);
    expect(effectiveRounds({ count: null, list: [] }, 3)).toHaveLength(1);
  });
  it("makes the last of several rounds a bracket by default, the others pools", () => {
    const r = effectiveRounds({ count: 3, list: [] }, 4);
    expect(r.map((x) => x.type)).toEqual(["pools", "pools", "knockout"]);
    expect(r[0].pools).toBe(4);
  });
  it("uses what was written", () => {
    const r = effectiveRounds({ count: 2, list: [{ qualifiers: 3 }, { type: "knockout", brackets: 2 }] }, 4);
    expect(r[0].qualifiers).toBe(3);
    expect(r[1]).toMatchObject({ type: "knockout", brackets: 2 });
  });
  it("always starts with pools", () => {
    expect(effectiveRounds({ count: 2, list: [{ type: "knockout" }] }, 2)[0].type).toBe("pools");
  });
});

describe("validateRounds", () => {
  it("accepts pools then bracket", () => {
    expect(validateRounds(effectiveRounds({ count: 2, list: [] }, 4))).toEqual([]);
  });
  it("refuses a bracket before the last round", () => {
    const rounds = effectiveRounds({ count: 3, list: [{}, { type: "knockout" }, {}] }, 4);
    expect(validateRounds(rounds)).toContain("bracket_not_last");
  });
});

describe("qualified teams and pools", () => {
  const rankings = [{ poolId: "A", ranking: ["A1", "A2", "A3"] }, { poolId: "B", ranking: ["B1", "B2", "B3"] }];
  it("sends the first of every pool, the 1st of each pool before the 2nd", () => {
    expect(qualifiedSeeds(rankings, 2)).toEqual(["A1", "B1", "A2", "B2"]);
  });
  it("deals the seeds into the pools of the next round", () => {
    expect(dealIntoPools(["s1", "s2", "s3", "s4"], 2)).toEqual([["s1", "s3"], ["s2", "s4"]]);
    // never a pool of one team
    expect(dealIntoPools(["s1", "s2", "s3"], 3)).toEqual([["s1", "s2", "s3"]]);
  });
  it("names the pools of the later rounds", () => {
    expect(roundPoolName("Poule", "A", 1)).toBe("Poule A");
    expect(roundPoolName("Poule", "B", 2)).toBe("Poule B · T2");
  });
});

describe("the size of a bracket (1/16, 1/8, 1/4, 1/2, final)", () => {
  it("is a power of two from 2 to 64", () => {
    expect([2, 4, 8, 16, 32, 64].every(isBracketSize)).toBe(true);
    expect([0, 1, 3, 6, 12, 128].some(isBracketSize)).toBe(false);
  });
  it("is kept for a bracket round only, and null when not given", () => {
    const rounds = effectiveRounds({ count: 3, list: [{}, { type: "pools", size: 8 }, { type: "knockout", size: 8 }] }, 4);
    expect(rounds.map((r) => r.size)).toEqual([null, null, 8]);
    expect(effectiveRounds({ count: 2, list: [{}, { type: "knockout" }] }, 4)[1].size).toBeNull();
  });
  it("refuses a size that is not a power of two", () => {
    expect(validateRounds(effectiveRounds({ count: 2, list: [{}, { type: "knockout", size: 6 }] }, 4))).toContain("bad_size");
    expect(validateRounds(effectiveRounds({ count: 2, list: [{}, { type: "knockout", size: 8 }] }, 4))).toEqual([]);
  });
});
