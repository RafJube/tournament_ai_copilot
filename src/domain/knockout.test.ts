import { describe, expect, it } from "vitest";
import { scheduleKnockoutRound } from "./knockout";
import { bracketPositions, firstRoundSlots, knockoutProgress, knockoutRoundName, qualifiedBrackets, teamsInRound } from "./knockout";

describe("bracketPositions", () => {
  it("lays seeds out so that 1 and 2 meet only in the final", () => {
    expect(bracketPositions(2)).toEqual([1, 2]);
    expect(bracketPositions(4)).toEqual([1, 4, 2, 3]);
    expect(bracketPositions(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
  });
});

describe("qualifiedBrackets", () => {
  const pools = [
    { poolId: "A", ranking: ["A1", "A2", "A3", "A4"] },
    { poolId: "B", ranking: ["B1", "B2", "B3", "B4"] },
  ];
  it("takes the first N of every pool, the 1st of every pool before the 2nd", () => {
    expect(qualifiedBrackets(pools, 2, 1)).toEqual([["A1", "B1", "A2", "B2"]]);
  });
  it("sends everybody else to a consolation bracket when asked", () => {
    expect(qualifiedBrackets(pools, 2, 2)).toEqual([["A1", "B1", "A2", "B2"], ["A3", "B3", "A4", "B4"]]);
  });
  it("drops a bracket that would have fewer than 2 teams", () => {
    expect(qualifiedBrackets([{ poolId: "A", ranking: ["A1", "A2", "A3"] }, { poolId: "B", ranking: ["B1", "B2"] }], 2, 2)).toEqual([["A1", "B1", "A2", "B2"]]);
  });
});

describe("firstRoundSlots", () => {
  it("gives the best seeds a bye when the count is not a power of two", () => {
    // 6 teams -> bracket of 8: seeds 7 and 8 do not exist, so seeds 2 and 1 skip round one
    expect(firstRoundSlots(["s1", "s2", "s3", "s4", "s5", "s6"])).toEqual(["s1", null, "s4", "s5", "s2", null, "s3", "s6"]);
  });
});

describe("knockoutProgress", () => {
  const seeds = ["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8"];
  it("asks for the quarter-finals first", () => {
    const p = knockoutProgress(seeds, []);
    expect(p).toMatchObject({ status: "generate", round: 0 });
    if (p.status === "generate") expect(p.pairs).toEqual([
      { slot: 0, teamA: "s1", teamB: "s8" }, { slot: 1, teamA: "s4", teamB: "s5" },
      { slot: 2, teamA: "s2", teamB: "s7" }, { slot: 3, teamA: "s3", teamB: "s6" },
    ]);
  });
  it("waits while a match is not finished", () => {
    const played = [
      { round: 0, slot: 0, teamA: "s1", teamB: "s8", winner: "s1" }, { round: 0, slot: 1, teamA: "s4", teamB: "s5", winner: null },
      { round: 0, slot: 2, teamA: "s2", teamB: "s7", winner: "s2" }, { round: 0, slot: 3, teamA: "s3", teamB: "s6", winner: "s3" },
    ];
    expect(knockoutProgress(seeds, played)).toEqual({ status: "waiting", round: 0 });
  });
  it("builds the semi-finals from the winners, in bracket order", () => {
    const played = [
      { round: 0, slot: 0, teamA: "s1", teamB: "s8", winner: "s8" }, { round: 0, slot: 1, teamA: "s4", teamB: "s5", winner: "s4" },
      { round: 0, slot: 2, teamA: "s2", teamB: "s7", winner: "s2" }, { round: 0, slot: 3, teamA: "s3", teamB: "s6", winner: "s6" },
    ];
    const p = knockoutProgress(seeds, played);
    expect(p).toMatchObject({ status: "generate", round: 1 });
    if (p.status === "generate") expect(p.pairs).toEqual([{ slot: 0, teamA: "s8", teamB: "s4" }, { slot: 1, teamA: "s2", teamB: "s6" }]);
  });
  it("lets a bye go straight to the next round", () => {
    const six = ["s1", "s2", "s3", "s4", "s5", "s6"];
    const first = knockoutProgress(six, []);
    expect(first).toMatchObject({ status: "generate", round: 0 });
    if (first.status === "generate") expect(first.pairs).toEqual([{ slot: 1, teamA: "s4", teamB: "s5" }, { slot: 3, teamA: "s3", teamB: "s6" }]);
    const played = [{ round: 0, slot: 1, teamA: "s4", teamB: "s5", winner: "s5" }, { round: 0, slot: 3, teamA: "s3", teamB: "s6", winner: "s3" }];
    const semi = knockoutProgress(six, played);
    if (semi.status === "generate") expect(semi.pairs).toEqual([{ slot: 0, teamA: "s1", teamB: "s5" }, { slot: 1, teamA: "s2", teamB: "s3" }]);
    else throw new Error("expected the semi-finals");
  });
  it("ends with a champion", () => {
    const played = [
      { round: 0, slot: 0, teamA: "s1", teamB: "s2", winner: "s2" },
    ];
    expect(knockoutProgress(["s1", "s2"], played)).toEqual({ status: "complete", champion: "s2" });
  });
});

describe("round names", () => {
  it("names the rounds from the teams still in them", () => {
    expect([2, 4, 8, 16].map((n) => knockoutRoundName(n).name)).toEqual(["final", "semi", "quarter", "round_of"]);
    expect(knockoutRoundName(16).of).toBe(16);
    expect([0, 1, 2].map((r) => teamsInRound(8, r))).toEqual([8, 4, 2]);
    expect(teamsInRound(6, 0)).toBe(8);
  });
});

describe("scheduleKnockoutRound", () => {
  const pairs = [0, 1, 2, 3].map((slot) => ({ bracket: 1, round: 0, slot, teamA: `a${slot}`, teamB: `b${slot}` }));
  it("fills the fields slot after slot, from the given moment", () => {
    const start = new Date("2027-06-12T10:00:00Z");
    const planned = scheduleKnockoutRound(pairs, { fieldIds: ["f1", "f2"], notBefore: start, matchMinutes: 30, breakMinutes: 10 });
    expect(planned.map((m) => [m.slot, m.fieldId, m.startsAt.toISOString().slice(11, 16)])).toEqual([
      [0, "f1", "10:00"], [1, "f2", "10:00"], [2, "f1", "10:40"], [3, "f2", "10:40"],
    ]);
    expect(planned[0].endsAt.toISOString().slice(11, 16)).toBe("10:30");
  });
  it("puts the main bracket before the consolation bracket", () => {
    const mixed = [{ bracket: 2, round: 0, slot: 0, teamA: "x", teamB: "y" }, { bracket: 1, round: 0, slot: 0, teamA: "a", teamB: "b" }];
    const planned = scheduleKnockoutRound(mixed, { fieldIds: ["f1"], notBefore: new Date(0), matchMinutes: 20, breakMinutes: 0 });
    expect(planned.map((m) => m.bracket)).toEqual([1, 2]);
  });
  it("needs a field", () => {
    expect(() => scheduleKnockoutRound(pairs, { fieldIds: [], notBefore: new Date(0), matchMinutes: 20, breakMinutes: 0 })).toThrow(RangeError);
  });
});
