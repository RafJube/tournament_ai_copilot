import { describe, expect, it } from "vitest";
import { computeReferenceUpdates, type RefMatch, type RefPool } from "./referenceUpdates";

const rules = { win: 3, draw: 1, loss: 0, tiebreakers: [], headToHead: "mini_table" as const };
const base: RefMatch = { id: "", tour: 1, stage: "pool", poolId: null, bracket: null, round: null, slot: null, teamA: null, teamB: null, sourceA: null, sourceB: null, status: "scheduled", scoreA: null, scoreB: null, sets: null, forfeitBy: null };
const poolMatch = (id: string, poolId: string, a: string, b: string, scoreA: number | null, scoreB: number | null, status = "done"): RefMatch => ({ ...base, id, poolId, teamA: a, teamB: b, scoreA, scoreB, status });
const pools: RefPool[] = [
  { id: "PA", tour: 1, position: 1, teamIds: ["A1", "A2", "A3"] },
  { id: "PB", tour: 1, position: 2, teamIds: ["B1", "B2", "B3"] },
];
const semi = (id: string, slot: number, a: [number, number], b: [number, number], status = "scheduled"): RefMatch => ({
  ...base, id, tour: 2, stage: "knockout", bracket: 1, round: 0, slot, status,
  sourceA: { k: "rank", tour: 1, pool: a[0], rank: a[1] }, sourceB: { k: "rank", tour: 1, pool: b[0], rank: b[1] },
});
const final = (status = "scheduled"): RefMatch => ({
  ...base, id: "final", tour: 2, stage: "knockout", bracket: 1, round: 1, slot: 0, status,
  sourceA: { k: "winner", tour: 2, bracket: 1, round: 0, slot: 0 }, sourceB: { k: "winner", tour: 2, bracket: 1, round: 0, slot: 1 },
});
// pool A: A1 beats everybody, then A2, then A3; pool B likewise
const poolA = [poolMatch("a1", "PA", "A1", "A2", 2, 0), poolMatch("a2", "PA", "A1", "A3", 2, 0), poolMatch("a3", "PA", "A2", "A3", 1, 0)];
const poolB = [poolMatch("b1", "PB", "B1", "B2", 2, 0), poolMatch("b2", "PB", "B1", "B3", 2, 0), poolMatch("b3", "PB", "B2", "B3", 1, 0)];
const run = (matches: RefMatch[]) => computeReferenceUpdates({ pools, matches, rules, kind: "score", trackSetPoints: false });

describe("computeReferenceUpdates", () => {
  it("fills the semi-finals once both pools are over (1st of A against 2nd of B...)", () => {
    const updates = run([...poolA, ...poolB, semi("s0", 0, [0, 1], [1, 2]), semi("s1", 1, [1, 1], [0, 2]), final()]);
    expect(updates).toEqual([
      { matchId: "s0", teamA: "A1", teamB: "B2" },
      { matchId: "s1", teamA: "B1", teamB: "A2" },
    ]);
  });
  it("fills what it can: a team whose pool is over, not the one whose pool is still being played", () => {
    const unfinishedB = [poolMatch("b1", "PB", "B1", "B2", 2, 0), poolMatch("b2", "PB", "B1", "B3", null, null, "scheduled"), poolMatch("b3", "PB", "B2", "B3", 1, 0)];
    const updates = run([...poolA, ...unfinishedB, semi("s0", 0, [0, 1], [1, 2]), semi("s1", 1, [1, 1], [0, 2])]);
    expect(updates).toEqual([
      { matchId: "s0", teamA: "A1", teamB: null }, // B's 2nd is not known yet
      { matchId: "s1", teamA: null, teamB: "A2" },
    ]);
  });
  it("sends nothing while no pool is over", () => {
    const open = [poolMatch("a1", "PA", "A1", "A2", null, null, "scheduled")];
    expect(run([...open, semi("s0", 0, [0, 1], [1, 2])])).toEqual([]);
  });
  it("sends the winners of the semi-finals to the final", () => {
    const s0 = { ...semi("s0", 0, [0, 1], [1, 2]), teamA: "A1", teamB: "B2", status: "done", scoreA: 21, scoreB: 10 };
    const s1 = { ...semi("s1", 1, [1, 1], [0, 2]), teamA: "B1", teamB: "A2", status: "done", scoreA: 5, scoreB: 21 };
    expect(run([...poolA, ...poolB, s0, s1, final()])).toEqual([{ matchId: "final", teamA: "A1", teamB: "A2" }]);
  });
  it("waits for a decided match (a draw decides nothing)", () => {
    const s0 = { ...semi("s0", 0, [0, 1], [1, 2]), teamA: "A1", teamB: "B2", status: "done", scoreA: 10, scoreB: 10 };
    expect(run([...poolA, ...poolB, s0, final()])).toEqual([]);
  });
  it("takes a team back when a correction changed the standings, until the match starts", () => {
    // B2 is in the semi-final but B3 is now 2nd of pool B after a corrected score
    const corrected = [poolMatch("b1", "PB", "B1", "B2", 2, 0), poolMatch("b2", "PB", "B1", "B3", 2, 0), poolMatch("b3", "PB", "B2", "B3", 0, 1)];
    const filled = { ...semi("s0", 0, [0, 1], [1, 2]), teamA: "A1", teamB: "B2" };
    expect(run([...poolA, ...corrected, filled])).toEqual([{ matchId: "s0", teamA: "A1", teamB: "B3" }]);
  });
  it("never touches a match that has started", () => {
    const started = { ...semi("s0", 0, [0, 1], [1, 2]), teamA: "A3", teamB: "B3", status: "in_progress" };
    expect(run([...poolA, ...poolB, started])).toEqual([]);
  });
  it("leaves matches without a source alone", () => {
    expect(run([...poolA, ...poolB, { ...base, id: "plain", tour: 2, teamA: "A1", teamB: "B1" }])).toEqual([]);
  });
  it("fills the best 3rds (across the pools) once EVERY pool is over, using the overall criteria", () => {
    // 3 pools of 3, 1st beats 2nd beats 3rd. The 3rd of A lost by 1, of B by 3 goals: the best 3rd is the one with the smaller loss
    const three = (pool: string, a: string, b: string, c: string, lossMargin: number): RefMatch[] => [
      poolMatch(`${pool}1`, pool, a, b, 2, 0), poolMatch(`${pool}2`, pool, a, c, 3 + lossMargin, 3), poolMatch(`${pool}3`, pool, b, c, 1 + lossMargin, 1),
    ];
    const pools3: RefPool[] = ["PA", "PB", "PC"].map((id, i) => ({ id, tour: 1, position: i + 1, teamIds: [`${id[1]}1`, `${id[1]}2`, `${id[1]}3`] }));
    const matches = [...three("PA", "A1", "A2", "A3", 1), ...three("PB", "B1", "B2", "B3", 3), ...three("PC", "C1", "C2", "C3", 2)];
    const bestFirst: RefMatch = { ...base, id: "x", tour: 2, stage: "knockout", bracket: 1, round: 0, slot: 0, sourceA: { k: "best", tour: 1, rank: 3, nth: 1 }, sourceB: { k: "best", tour: 1, rank: 3, nth: 2 } };
    const result = computeReferenceUpdates({ pools: pools3, matches: [...matches, bestFirst], rules, kind: "score", trackSetPoints: false, overallRanking: ["points", "difference"] });
    // the 3rds all have 0 points: the best two are the ones with the smallest goal difference deficit (A3 -1... then C3 -2)
    expect(result).toEqual([{ matchId: "x", teamA: "A3", teamB: "C3" }]);
    // nothing while a pool is still being played
    const unfinished = [...matches.slice(0, 6), poolMatch("PC1", "PC", "C1", "C2", null, null, "scheduled"), ...matches.slice(7)];
    expect(computeReferenceUpdates({ pools: pools3, matches: [...unfinished, bestFirst], rules, kind: "score", trackSetPoints: false })).toEqual([{ matchId: "x", teamA: null, teamB: null }].filter(() => false));
  });
});
