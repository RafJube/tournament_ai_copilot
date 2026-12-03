import { describe, expect, it } from "vitest";
import { computeOverallRanking, type PoolStandingRow } from "./overallRanking";

const row = (teamName: string, poolName: string, rank: number, played: number, points: number, difference: number, scoreFor = 0, wins = 0): PoolStandingRow => ({
  teamId: teamName, teamName, poolId: poolName, poolName, rank, played, wins, draws: 0, losses: 0, scoreFor, scoreAgainst: 0, difference, points,
});
const names = (rows: { teamName: string }[]) => rows.map((r) => r.teamName);

describe("computeOverallRanking (default: points, then difference)", () => {
  it("ranks by points first, whatever the rank in the pool", () => {
    const rows = computeOverallRanking([
      row("A1", "A", 1, 3, 6, 4), // pool winner but fewer points
      row("A2", "A", 2, 3, 9, 10), // runner-up with more points
      row("B1", "B", 1, 3, 7, 5),
      row("B2", "B", 2, 3, 3, -4),
    ]);
    expect(names(rows)).toEqual(["A2", "B1", "A1", "B2"]);
    expect(rows.map((r) => r.overallRank)).toEqual([1, 2, 3, 4]);
  });

  it("then by difference when the points are equal", () => {
    expect(names(computeOverallRanking([row("X", "A", 1, 3, 6, 2), row("Y", "B", 2, 3, 6, 6), row("Z", "C", 1, 3, 6, -1)]))).toEqual(["Y", "X", "Z"]);
  });

  it("shares a rank between teams equal on points and difference (1, 1, 3)", () => {
    const rows = computeOverallRanking([row("Z", "C", 1, 2, 6, 4), row("A", "A", 2, 2, 6, 4), row("M", "B", 1, 3, 3, 1)]);
    expect(rows.map((r) => [r.teamName, r.overallRank, r.tied])).toEqual([["A", 1, true], ["Z", 1, true], ["M", 3, false]]);
  });

  it("handles an empty list and teams that have not played", () => {
    expect(computeOverallRanking([])).toEqual([]);
    expect(names(computeOverallRanking([row("N", "A", 1, 0, 0, 0), row("P", "B", 1, 2, 3, 1)]))).toEqual(["P", "N"]);
  });
});

describe("computeOverallRanking (criteria given by the sport)", () => {
  const rows = () => [
    row("A1", "A", 1, 3, 6, 4, 10, 2), // pool winner, 2 pts per match
    row("A2", "A", 2, 3, 9, 10, 20, 3),
    row("B1", "B", 1, 2, 5, 3, 8, 1), // fewer matches: 2.5 pts per match
    row("B2", "B", 2, 2, 4, 9, 30, 1),
  ];

  it("pool_rank first reproduces 'every winner before every runner-up'", () => {
    expect(names(computeOverallRanking(rows(), ["pool_rank", "points", "difference"]))).toEqual(["A1", "B1", "A2", "B2"]);
  });
  it("points_per_match compares pools of different sizes", () => {
    expect(names(computeOverallRanking(rows(), ["points_per_match"]))).toEqual(["A2", "B1", "A1", "B2"]);
  });
  it("score_for and wins can be used", () => {
    expect(names(computeOverallRanking(rows(), ["score_for"]))).toEqual(["B2", "A2", "A1", "B1"]);
    // wins first (A2 3, A1 2, then B1 and B2 with 1 each), the points settle B1 (5) before B2 (4)
    expect(names(computeOverallRanking(rows(), ["wins", "points"]))).toEqual(["A2", "A1", "B1", "B2"]);
  });
  it("unknown criteria are ignored; none left falls back on points, then difference", () => {
    expect(names(computeOverallRanking(rows(), ["nonsense"]))).toEqual(names(computeOverallRanking(rows())));
    expect(names(computeOverallRanking(rows(), ["nonsense", "score_for"]))).toEqual(["B2", "A2", "A1", "B1"]);
  });
});

describe("computeOverallRanking (volleyball: points, set difference, point difference)", () => {
  const volley = ["points", "set_difference", "point_difference"];
  const v = (teamName: string, points: number, setDiff: number, pointDiff: number | null): PoolStandingRow => ({ ...row(teamName, "A", 1, 3, points, setDiff), pointDifference: pointDiff });

  it("ranks by points, then set difference, then the difference of the points of the sets", () => {
    const rows = computeOverallRanking([v("D", 6, 2, 10), v("A", 9, 0, -5), v("C", 6, 3, -20), v("B", 6, 2, 40)], volley);
    expect(names(rows)).toEqual(["A", "C", "B", "D"]);
    expect(rows.map((r) => r.overallRank)).toEqual([1, 2, 3, 4]);
  });
  it("skips the point difference when it is unknown for a team (set details missing): never guessed", () => {
    const rows = computeOverallRanking([v("X", 6, 2, 10), v("Y", 6, 2, null)], volley);
    expect(rows.every((r) => r.overallRank === 1 && r.tied)).toBe(true);
  });
});
