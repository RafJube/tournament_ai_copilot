import { describe, expect, it } from "vitest";
import { bracketSeedSources, buildLaterRounds, qualifierSources, resolveSource, sourceKey } from "./plan";
import { effectiveRounds } from "./rounds";

const start = new Date("2027-06-12T10:00:00Z");
const base = { firstRoundEnd: start, fieldIds: ["f1", "f2"], matchMinutes: 30, breakMinutes: 10 };

describe("qualifierSources", () => {
  it("lists the 1st of every pool, then the 2nd...", () => {
    expect(qualifierSources(1, [4, 4], 1, 2).map(sourceKey)).toEqual(["rank:1:0:1", "rank:1:1:1", "rank:1:0:2", "rank:1:1:2"]);
  });
  it("skips a rank a small pool does not have", () => {
    expect(qualifierSources(1, [3, 2], 1, 3).map(sourceKey)).toEqual(["rank:1:0:1", "rank:1:1:1", "rank:1:0:2", "rank:1:1:2", "rank:1:0:3"]);
  });
});

describe("buildLaterRounds: pools then a bracket", () => {
  const rounds = effectiveRounds({ count: 2, list: [{ qualifiers: 2 }, { type: "knockout", brackets: 1 }] }, 2);
  const plan = buildLaterRounds({ ...base, rounds, firstRoundPoolSizes: [4, 4] })!;
  it("creates the whole bracket now: 2 semi-finals and the final", () => {
    expect(plan.pools).toEqual([]);
    expect(plan.matches.map((m) => [m.round, m.slot])).toEqual([[0, 0], [0, 1], [1, 0]]);
  });
  it("seeds the semi-finals from the pools (1st of A against 2nd of B)", () => {
    const [m0, m1] = plan.matches;
    expect([m0.sourceA, m0.sourceB].map(sourceKey)).toEqual(["rank:1:0:1", "rank:1:1:2"]);
    expect([m1.sourceA, m1.sourceB].map(sourceKey)).toEqual(["rank:1:1:1", "rank:1:0:2"]);
  });
  it("makes the final wait for the winners of the semi-finals", () => {
    const final = plan.matches[2];
    expect([final.sourceA, final.sourceB].map(sourceKey)).toEqual(["win:2:1:0:0", "win:2:1:0:1"]);
  });
  it("puts the final after the semi-finals", () => {
    const [semi, , final] = plan.matches;
    expect(final.startsAt.getTime()).toBeGreaterThanOrEqual(semi.endsAt.getTime() + 10 * 60_000);
    expect(semi.startsAt.getTime()).toBeGreaterThanOrEqual(start.getTime() + 10 * 60_000);
  });
});

describe("buildLaterRounds: byes", () => {
  it("lets the best seed skip a round when the bracket is not full", () => {
    // 3 pools of 2, 1 qualifier each... use 2 qualifiers of 3 pools of 3 = 6 teams -> bracket of 8 with 2 byes
    const rounds = effectiveRounds({ count: 2, list: [{ qualifiers: 2 }, { type: "knockout", brackets: 1 }] }, 3);
    const plan = buildLaterRounds({ ...base, rounds, firstRoundPoolSizes: [3, 3, 3] })!;
    // round 0: only the 2 real pairs (seeds 4-5 and 3-6); round 1: 2 semi-finals; round 2: final
    expect(plan.matches.filter((m) => m.round === 0)).toHaveLength(2);
    const semi = plan.matches.filter((m) => m.round === 1);
    expect(semi).toHaveLength(2);
    // the seed that had a bye goes straight into a semi-final as a pool rank, the other side is a winner
    expect(semi.some((m) => m.sourceA.k === "rank" || m.sourceB.k === "rank")).toBe(true);
  });
});

describe("buildLaterRounds: pools in the middle", () => {
  const rounds = effectiveRounds({ count: 3, list: [{ qualifiers: 2 }, { type: "pools", pools: 2, qualifiers: 1 }, { type: "knockout" }] }, 2);
  const plan = buildLaterRounds({ ...base, rounds, firstRoundPoolSizes: [4, 4] })!;
  it("creates the pools of round 2 and their matches", () => {
    expect(plan.pools).toEqual([{ tour: 2, index: 0 }, { tour: 2, index: 1 }]);
    const round2 = plan.matches.filter((m) => m.tour === 2);
    // 2 qualified per pool = 4 teams over 2 pools of 2: one match each
    expect(round2).toHaveLength(2);
    expect(round2.every((m) => m.stage === "pool" && m.laterPool !== null)).toBe(true);
  });
  it("sends the winner of each pool of round 2 to the final", () => {
    const round3 = plan.matches.filter((m) => m.tour === 3);
    expect(round3).toHaveLength(1);
    expect([round3[0].sourceA, round3[0].sourceB].map(sourceKey)).toEqual(["rank:2:0:1", "rank:2:1:1"]);
  });
  it("starts round 3 after round 2", () => {
    const end2 = Math.max(...plan.matches.filter((m) => m.tour === 2).map((m) => m.endsAt.getTime()));
    const start3 = Math.min(...plan.matches.filter((m) => m.tour === 3).map((m) => m.startsAt.getTime()));
    expect(start3).toBeGreaterThanOrEqual(end2 + 10 * 60_000);
  });
});

describe("buildLaterRounds: refusals", () => {
  it("cannot be built when too few teams go through", () => {
    const rounds = effectiveRounds({ count: 2, list: [{ qualifiers: 1 }, { type: "knockout" }] }, 1);
    expect(buildLaterRounds({ ...base, rounds, firstRoundPoolSizes: [4] })).toBeNull();
  });
});

describe("resolveSource", () => {
  const ctx = { rankings: new Map([["1:0", ["A", "B", "C"]], ["1:1", null]]), winners: new Map([["2:1:0:0", "A"], ["2:1:0:1", null]]) };
  it("gives the team of a finished pool, and nothing while it is not over", () => {
    expect(resolveSource(ctx, { k: "rank", tour: 1, pool: 0, rank: 2 })).toBe("B");
    expect(resolveSource(ctx, { k: "rank", tour: 1, pool: 1, rank: 1 })).toBeNull();
    expect(resolveSource(ctx, { k: "rank", tour: 1, pool: 0, rank: 9 })).toBeNull();
  });
  it("gives the winner of a decided match only", () => {
    expect(resolveSource(ctx, { k: "winner", tour: 2, bracket: 1, round: 0, slot: 0 })).toBe("A");
    expect(resolveSource(ctx, { k: "winner", tour: 2, bracket: 1, round: 0, slot: 1 })).toBeNull();
  });
});

describe("bracketSeedSources: a bracket of a given size", () => {
  const keys = (list: { k: string }[]) => list.map((x) => sourceKey(x as Parameters<typeof sourceKey>[0]));
  it("takes whole ranks while they fit (3 pools of 4, size 6: the 1st and 2nd of every pool)", () => {
    const { main, rest } = bracketSeedSources(1, [4, 4, 4], 6);
    expect(keys(main)).toEqual(["rank:1:0:1", "rank:1:1:1", "rank:1:2:1", "rank:1:0:2", "rank:1:1:2", "rank:1:2:2"]);
    expect(rest).toHaveLength(6);
  });
  it("completes with the BEST of the next rank when it does not fit (3 pools, size 8: the 2 best 3rds)", () => {
    const { main, rest } = bracketSeedSources(1, [4, 4, 4], 8);
    expect(keys(main).slice(6)).toEqual(["best:1:3:1", "best:1:3:2"]);
    expect(main).toHaveLength(8);
    // the third best 3rd and the 4ths go to the consolation bracket
    expect(keys(rest)).toEqual(["best:1:3:3", "rank:1:0:4", "rank:1:1:4", "rank:1:2:4"]);
  });
  it("uses a full rank when the size is a multiple of the number of pools (4 pools, size 8)", () => {
    const { main } = bracketSeedSources(1, [4, 4, 4, 4], 8);
    expect(main.every((s) => s.k === "rank")).toBe(true);
  });
  it("takes everybody when there are fewer teams than the size", () => {
    expect(bracketSeedSources(1, [2, 2], 16).main).toHaveLength(4);
  });
});

describe("buildLaterRounds: a bracket of a given size adapts to the number of teams", () => {
  const plan = (size: number, sizes: number[], brackets: 1 | 2 = 1) => buildLaterRounds({
    ...base, firstRoundPoolSizes: sizes,
    rounds: effectiveRounds({ count: 2, list: [{}, { type: "knockout", brackets, size }] }, sizes.length),
  })!;
  it("1/4 finals with 8 teams from 3 pools: 4 quarter-finals, no bye, the best 3rds in", () => {
    const p = plan(8, [4, 4, 4]);
    expect(p.matches.filter((m) => m.round === 0)).toHaveLength(4);
    expect(p.matches.flatMap((m) => [m.sourceA, m.sourceB]).filter((s) => s.k === "best")).toHaveLength(2);
  });
  it("1/2 finals with 4 teams: 2 semi-finals and a final", () => {
    expect(plan(4, [4, 4, 4]).matches.map((m) => [m.round, m.slot])).toEqual([[0, 0], [0, 1], [1, 0]]);
  });
  it("1/8 finals with 16 teams: 8 + 4 + 2 + 1 matches", () => {
    const p = plan(16, [5, 5, 5, 5]);
    expect([0, 1, 2, 3].map((r) => p.matches.filter((m) => m.round === r).length)).toEqual([8, 4, 2, 1]);
  });
  it("a consolation bracket takes the others, with byes when their number is not a power of two", () => {
    const p = plan(8, [4, 4, 4], 2); // 12 teams: 8 in the main bracket, 4 in the consolation (semi-finals + final)
    expect(p.matches.filter((m) => m.bracket === 2).map((m) => m.round).sort()).toEqual([0, 0, 1]);
  });
});

describe("resolveSource: the best of a rank", () => {
  it("gives the n-th best team of that rank, and nothing while a pool of the round is not over", () => {
    const ctx = { rankings: new Map(), winners: new Map(), best: new Map<string, readonly string[] | null>([["1:3", ["C3", "A3", "B3"]], ["1:2", null]]) };
    expect(resolveSource(ctx, { k: "best", tour: 1, rank: 3, nth: 1 })).toBe("C3");
    expect(resolveSource(ctx, { k: "best", tour: 1, rank: 3, nth: 3 })).toBe("B3");
    expect(resolveSource(ctx, { k: "best", tour: 1, rank: 2, nth: 1 })).toBeNull();
    expect(resolveSource(ctx, { k: "best", tour: 1, rank: 4, nth: 1 })).toBeNull();
  });
});
