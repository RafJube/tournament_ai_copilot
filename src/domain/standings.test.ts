import { describe, expect, it } from "vitest";
import { computeStandings, supportedTiebreakers, type StandingsMatch, type StandingsRules } from "./standings";

const football: StandingsRules = { win: 3, draw: 1, loss: 0, tiebreakers: ["head_to_head", "goal_difference", "goals_for"] };
const m = (teamA: string, teamB: string, scoreA: number | null, scoreB: number | null, status: StandingsMatch["status"] = "done"): StandingsMatch => ({ teamA, teamB, scoreA, scoreB, status });
const ids = (rows: { teamId: string }[]) => rows.map((r) => r.teamId);

describe("computeStandings: points", () => {
  it("counts wins, draws and losses with the points of the sport", () => {
    const rows = computeStandings(["a", "b", "c"], [m("a", "b", 2, 0), m("b", "c", 1, 1), m("a", "c", 0, 3)], football, "score");
    const byId = Object.fromEntries(rows.map((r) => [r.teamId, r]));
    expect(byId.c).toMatchObject({ played: 2, wins: 1, draws: 1, losses: 0, points: 4, scoreFor: 4, scoreAgainst: 1, difference: 3 });
    expect(byId.a).toMatchObject({ played: 2, wins: 1, losses: 1, points: 3 });
    expect(byId.b).toMatchObject({ played: 2, draws: 1, losses: 1, points: 1 });
    expect(ids(rows)).toEqual(["c", "a", "b"]);
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3]);
  });

  it("gives points to a loser when the sport does (basket 2-1)", () => {
    const basket: StandingsRules = { win: 2, draw: 0, loss: 1, tiebreakers: ["head_to_head", "point_difference"] };
    const rows = computeStandings(["a", "b"], [m("a", "b", 21, 15)], basket, "score");
    expect(rows.find((r) => r.teamId === "a")!.points).toBe(2);
    expect(rows.find((r) => r.teamId === "b")!.points).toBe(1);
  });

  it("only counts finished matches with both scores, between teams of the pool", () => {
    const rows = computeStandings(
      ["a", "b"],
      [m("a", "b", 1, 0, "in_progress"), m("a", "b", 1, 0, "scheduled"), m("a", "b", 1, 0, "cancelled"), m("a", "b", null, 0), m("a", "x", 5, 0), m("a", "b", 3, 1)],
      football, "score",
    );
    expect(rows.find((r) => r.teamId === "a")).toMatchObject({ played: 1, points: 3, scoreFor: 3 });
  });

  it("lists a team without any match with zero points", () => {
    const rows = computeStandings(["a", "b", "z"], [m("a", "b", 1, 0)], football, "score");
    // z and b both have 0 points; z (0) is ahead of b (-1 on the goal difference)
    expect(rows.find((r) => r.teamId === "z")).toMatchObject({ played: 0, points: 0, rank: 2 });
    expect(rows.find((r) => r.teamId === "b")).toMatchObject({ played: 1, points: 0, rank: 3 });
  });
});

describe("computeStandings: tie-breakers", () => {
  it("uses the head to head before the goal difference", () => {
    // a and b both end on 4 points; a has the far better goal difference (+5 against 0), but b beat a: b ranks above a
    const matches = [m("a", "b", 0, 1), m("a", "c", 6, 0), m("a", "d", 0, 0), m("b", "c", 0, 1), m("b", "d", 0, 0), m("c", "d", 0, 1)];
    const rows = computeStandings(["a", "b", "c", "d"], matches, football, "score");
    const byId = Object.fromEntries(rows.map((r) => [r.teamId, r]));
    expect([byId.a.points, byId.b.points]).toEqual([4, 4]);
    expect([byId.a.difference, byId.b.difference]).toEqual([5, 0]);
    expect(ids(rows)).toEqual(["d", "b", "a", "c"]);
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3, 4]);
    expect(rows.every((r) => !r.tied)).toBe(true);
  });

  it("falls back on the goal difference, then on the goals scored", () => {
    // a and b: 3 points each, no head to head (they did not meet)
    const diff = computeStandings(["a", "b", "c", "d"], [m("a", "c", 3, 0), m("b", "d", 1, 0)], football, "score");
    expect(ids(diff).slice(0, 2)).toEqual(["a", "b"]); // difference +3 against +1
    const goals = computeStandings(["a", "b", "c", "d"], [m("a", "c", 4, 2), m("b", "d", 3, 1)], football, "score");
    expect(ids(goals).slice(0, 2)).toEqual(["a", "b"]); // same difference +2, more goals scored
  });

  it("gives a shared rank to teams that nothing separates, then skips the next rank", () => {
    const rows = computeStandings(["a", "b", "c"], [m("a", "c", 1, 0), m("b", "c", 1, 0)], football, "score");
    expect(rows.map((r) => [r.teamId, r.rank, r.tied])).toEqual([["a", 1, true], ["b", 1, true], ["c", 3, false]]);
  });

  it("applies the head to head only among the tied teams (three-way tie)", () => {
    // a, b, c each beat one of the others: equal on points and on the mini-league, so the next criterion decides
    const matches = [m("a", "b", 2, 0), m("b", "c", 1, 0), m("c", "a", 3, 0)];
    const rows = computeStandings(["a", "b", "c"], matches, football, "score");
    expect(rows.every((r) => r.points === 3)).toBe(true);
    expect(ids(rows)).toEqual(["c", "a", "b"]); // goal difference +2, +1, -3
  });

  it("is deterministic: tied teams are shown in alphabetical order of their name", () => {
    const names: Record<string, string> = { t1: "Zèbres", t2: "Aigles" };
    const rows = computeStandings(["t1", "t2"], [], football, "score", (id) => names[id]);
    expect(ids(rows)).toEqual(["t2", "t1"]);
    expect(rows.every((r) => r.rank === 1 && r.tied)).toBe(true);
  });
});

describe("computeStandings: sets sports", () => {
  const volley: StandingsRules = { win: 3, draw: 0, loss: 0, tiebreakers: ["head_to_head", "set_difference", "point_difference"] };

  it("uses the sets won as the score and the set difference as a tie-breaker", () => {
    const rows = computeStandings(["a", "b", "c"], [m("a", "c", 2, 0), m("b", "c", 2, 1), m("a", "b", 0, 2)], volley, "sets");
    expect(rows.find((r) => r.teamId === "b")).toMatchObject({ points: 6, scoreFor: 4, scoreAgainst: 1, difference: 3 });
    expect(rows[0].teamId).toBe("b");
  });

  it("ignores a tie-breaker the sport cannot compute (points inside the sets are not stored)", () => {
    expect(supportedTiebreakers("sets", ["head_to_head", "set_difference", "point_difference"])).toEqual(["head_to_head", "set_difference"]);
    expect(supportedTiebreakers("score", ["head_to_head", "set_difference", "goals_for", "nonsense"])).toEqual(["head_to_head", "goals_for"]);
    const onlyPoints: StandingsRules = { win: 3, draw: 0, loss: 0, tiebreakers: ["point_difference"] };
    const rows = computeStandings(["a", "b"], [], onlyPoints, "sets");
    expect(rows.map((r) => r.rank)).toEqual([1, 1]); // nothing usable: shared rank, no crash
  });
});

describe("computeStandings: robustness", () => {
  it("never mutates its input and ignores duplicate team ids", () => {
    const teams = ["a", "b", "a"];
    const matches = [m("a", "b", 1, 0)];
    const copy = structuredClone(matches);
    const rows = computeStandings(teams, matches, football, "score");
    expect(rows).toHaveLength(2);
    expect(matches).toEqual(copy);
    expect(teams).toEqual(["a", "b", "a"]);
  });
  it("works for an empty pool", () => {
    expect(computeStandings([], [], football, "score")).toEqual([]);
  });
});
