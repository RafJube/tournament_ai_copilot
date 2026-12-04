import { describe, expect, it } from "vitest";
import { computeFinalRanking, type KnockoutMatch } from "./finalRanking";
import type { PoolStandingRow } from "./overallRanking";

const row = (id: string, points: number, poolId = "p1", poolName = "Poule A"): PoolStandingRow => ({
  teamId: id, teamName: id.toUpperCase(), poolId, poolName, rank: 1, played: 3, wins: 0, draws: 0, losses: 0, scoreFor: 0, scoreAgainst: 0, difference: 0, points,
});
const ko = (round: number, a: string | null, b: string | null, sa: number | null, sb: number | null): KnockoutMatch => ({ bracket: 1, round, teamA: a, teamB: b, scoreA: sa, scoreB: sb, status: sa === null ? "scheduled" : "done" });

describe("computeFinalRanking", () => {
  // 8 teams in 2 pools, a bracket of 4 (semi-finals, final): a, b, c, d qualify; e, f, g, h are out in the pools
  const pools = [{ tour: 1, rows: ["a", "b", "c", "d"].map((id, i) => row(id, 9 - i)).concat(["e", "f", "g", "h"].map((id, i) => row(id, 3 - i * 0.5))) }];

  it("ranks the champion first, then the finalist, the semi-finalists, then the teams out in the pools", () => {
    const result = computeFinalRanking({
      poolRounds: pools,
      knockout: [ko(0, "a", "d", 2, 1), ko(0, "b", "c", 0, 3), ko(1, "a", "c", 1, 0)],
    });
    expect(result.map((r) => [r.teamId, r.overallRank, r.tied])).toEqual([
      ["a", 1, false], ["c", 2, false], ["b", 3, true], ["d", 3, true], ["e", 5, false], ["f", 6, false], ["g", 7, false], ["h", 8, false],
    ]);
    expect(result[0].stage).toEqual({ kind: "champion", bracket: 1 });
    expect(result[1].stage).toEqual({ kind: "finalist", bracket: 1 });
    expect(result[2].stage).toEqual({ kind: "knockout", bracket: 1, teams: 4 });
    expect(result[4].stage).toEqual({ kind: "pools", tour: 1 });
  });

  it("while the final is not played, the two finalists share the first rank", () => {
    const result = computeFinalRanking({ poolRounds: pools, knockout: [ko(0, "a", "d", 2, 1), ko(0, "b", "c", 0, 3), ko(1, "a", "c", null, null)] });
    expect(result.slice(0, 2).map((r) => [r.teamId, r.overallRank, r.tied])).toEqual([["a", 1, true], ["c", 1, true]]);
  });

  it("puts a consolation bracket after the main one", () => {
    const result = computeFinalRanking({
      poolRounds: pools,
      knockout: [ko(0, "a", "b", 2, 1), { ...ko(0, "e", "f", 1, 0), bracket: 2 }, { ...ko(1, "g", "h", 1, 0), bracket: 2 }],
    });
    const order = result.map((r) => r.teamId);
    expect(order.indexOf("a")).toBeLessThan(order.indexOf("e"));
    expect(result.find((r) => r.teamId === "e")!.stage).toMatchObject({ bracket: 2 });
  });

  it("with several pools rounds, the teams that went further rank before those out in round 1, and nobody appears twice", () => {
    const result = computeFinalRanking({
      poolRounds: [
        { tour: 1, rows: [row("a", 9), row("b", 6), row("c", 3), row("d", 0)] },
        { tour: 2, rows: [row("a", 6, "q1", "Poule A · T2"), row("b", 3, "q1", "Poule A · T2")] },
      ],
      knockout: [],
    });
    expect(result.map((r) => r.teamId)).toEqual(["a", "b", "c", "d"]);
    expect(result.map((r) => r.overallRank)).toEqual([1, 2, 3, 4]);
    expect(result[0].stage).toEqual({ kind: "pools", tour: 2 });
    expect(result[2].stage).toEqual({ kind: "pools", tour: 1 });
  });

  it("is the plain overall ranking when the tournament has one round and no bracket", () => {
    const result = computeFinalRanking({ poolRounds: [{ tour: 1, rows: [row("x", 3), row("y", 6)] }], knockout: [] });
    expect(result.map((r) => [r.teamId, r.overallRank])).toEqual([["y", 1], ["x", 2]]);
  });
});
