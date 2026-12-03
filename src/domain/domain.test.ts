import { describe, expect, it } from "vitest";
import {
  assignPools,
  poolLetter,
  detectConflicts,
  findConflictsForCandidate,
  generateRoundRobin,
  generateSchedule,
  resolveRules,
  type Match,
} from "./index";

const at = (h: number, m = 0) => new Date(Date.UTC(2027, 5, 12, h, m));
const match = (id: string, p: Partial<Match> = {}): Match => ({
  id, poolId: null, fieldId: "f1", teamA: "A", teamB: "B",
  startsAt: at(9), endsAt: at(10), status: "scheduled", ...p,
});

describe("resolveRules", () => {
  const defaults = {
    match_duration_minutes: 45,
    break_minutes: 15,
    scoring: { type: "sets", sets_to_win: 2 },
    standings: { win: 3, draw: 0, loss: 0, tiebreakers: ["head_to_head"] },
  };
  it("merges tournament rules over discipline defaults", () => {
    const rules = resolveRules(defaults, { pool_count: 2, scoring: { sets_to_win: 3 } });
    expect(rules.pool_count).toBe(2);
    expect(rules.match_duration_minutes).toBe(45);
    expect(rules.scoring).toMatchObject({ type: "sets", sets_to_win: 3 });
    expect(rules.standings.tiebreakers).toEqual(["head_to_head"]);
  });
  it("defaults to one pool and works for any sport", () => {
    expect(resolveRules({ match_duration_minutes: 20 }, {}).pool_count).toBe(1);
  });
  it("rejects invalid rules", () => {
    expect(() => resolveRules(defaults, { pool_count: 0 })).toThrow();
    expect(() => resolveRules(defaults, { pool_count: 2.5 })).toThrow();
    expect(() => resolveRules({}, {})).toThrow(); // duration is required
  });
});

describe("assignPools", () => {
  const teams = ["t1", "t2", "t3", "t4", "t5", "t6", "t7"];
  it("deals teams evenly (sizes differ by at most 1) and keeps every team once", () => {
    const pools = assignPools(teams, 3);
    expect(pools.map((p) => p.length).sort()).toEqual([2, 2, 3]);
    expect(pools.flat().sort()).toEqual([...teams].sort());
  });
  it("is deterministic", () => {
    expect(assignPools(teams, 2)).toEqual(assignPools(teams, 2));
  });
  it("supports a single pool and rejects invalid counts", () => {
    expect(assignPools(teams, 1)).toEqual([teams]);
    expect(() => assignPools(teams, 0)).toThrow(RangeError);
    expect(() => assignPools(teams, 1.5)).toThrow(RangeError);
  });
});

describe("poolLetter", () => {
  it("names pools A, B, C...", () => {
    expect([0, 1, 25].map(poolLetter)).toEqual(["A", "B", "Z"]);
    expect(() => poolLetter(26)).toThrow(RangeError);
    expect(() => poolLetter(-1)).toThrow(RangeError);
  });
});

describe("generateRoundRobin", () => {
  it.each([2, 3, 4, 5, 6])("every pair meets exactly once and nobody plays twice per round (%i teams)", (n) => {
    const teams = Array.from({ length: n }, (_, i) => `t${i}`);
    const rounds = generateRoundRobin(teams);
    const seen = new Set<string>();
    for (const round of rounds) {
      const inRound = round.flat();
      expect(new Set(inRound).size).toBe(inRound.length);
      for (const [a, b] of round) {
        const key = [a, b].sort().join("-");
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
    }
    expect(seen.size).toBe((n * (n - 1)) / 2);
  });
  it("returns nothing for fewer than 2 teams", () => {
    expect(generateRoundRobin([])).toEqual([]);
    expect(generateRoundRobin(["a"])).toEqual([]);
  });
});

describe("generateSchedule", () => {
  const rules = { match_duration_minutes: 45, break_minutes: 15 };
  const pools = [
    { poolId: "pA", teamIds: ["a1", "a2", "a3"] },
    { poolId: "pB", teamIds: ["b1", "b2", "b3"] },
  ];

  it("plans all pool matches without any conflict", () => {
    const planned = generateSchedule({ pools, fieldIds: ["f1", "f2"], startsAt: at(9), rules });
    expect(planned).toHaveLength(6);
    const asMatches: Match[] = planned.map((p, i) => ({ ...p, id: `m${i}`, status: "scheduled" }));
    expect(detectConflicts(asMatches)).toEqual([]);
  });
  it("works with a single field (sequential slots) and respects duration + break", () => {
    const planned = generateSchedule({ pools, fieldIds: ["f1"], startsAt: at(9), rules });
    expect(planned).toHaveLength(6);
    expect(new Set(planned.map((p) => p.startsAt.getTime())).size).toBe(6);
    expect(planned[1].startsAt.getTime() - planned[0].startsAt.getTime()).toBe(60 * 60_000);
    expect(planned[0].endsAt.getTime() - planned[0].startsAt.getTime()).toBe(45 * 60_000);
  });
  it("is deterministic and handles an even pool needing parallel rounds", () => {
    const input = { pools: [{ poolId: "p", teamIds: ["w", "x", "y", "z"] }], fieldIds: ["f1", "f2"], startsAt: at(9), rules };
    expect(generateSchedule(input)).toEqual(generateSchedule(input));
    const planned = generateSchedule(input);
    expect(planned).toHaveLength(6);
    const asMatches: Match[] = planned.map((p, i) => ({ ...p, id: `m${i}`, status: "scheduled" }));
    expect(detectConflicts(asMatches)).toEqual([]);
  });
  it("refuses to plan without a field", () => {
    expect(() => generateSchedule({ pools, fieldIds: [], startsAt: at(9), rules })).toThrow(RangeError);
  });
});

describe("detectConflicts", () => {
  it("accepts back-to-back matches on the same field (half-open intervals, same as SQL)", () => {
    const list = [match("m1", { endsAt: at(10) }), match("m2", { teamA: "C", teamB: "D", startsAt: at(10), endsAt: at(11) })];
    expect(detectConflicts(list)).toEqual([]);
  });
  it("detects field overlap", () => {
    const list = [match("m1"), match("m2", { teamA: "C", teamB: "D", startsAt: at(9, 30), endsAt: at(10, 30) })];
    expect(detectConflicts(list)).toEqual([{ type: "field_overlap", matchIds: ["m1", "m2"], fieldId: "f1" }]);
  });
  it("detects a team on two fields at the same time", () => {
    const list = [match("m1"), match("m2", { fieldId: "f2", teamA: "A", teamB: "C" })];
    expect(detectConflicts(list)).toEqual([{ type: "team_overlap", matchIds: ["m1", "m2"], teamId: "A" }]);
  });
  it("detects unavailable fields, invalid times and a team playing itself", () => {
    const list = [match("m1", { fieldId: "f9" }), match("m2", { teamA: "X", teamB: "X", fieldId: "f2", startsAt: at(12), endsAt: at(11) })];
    const types = detectConflicts(list, { unavailableFieldIds: ["f9"] }).map((c) => c.type).sort();
    expect(types).toEqual(["field_unavailable", "invalid_time", "same_team"]);
  });
  it("ignores cancelled matches", () => {
    const list = [match("m1"), match("m2", { status: "cancelled" })];
    expect(detectConflicts(list)).toEqual([]);
  });
  it("does not report a conflict on a field-less match", () => {
    const list = [match("m1", { fieldId: null }), match("m2", { fieldId: null, teamA: "C", teamB: "D" })];
    expect(detectConflicts(list)).toEqual([]);
  });
});

describe("findConflictsForCandidate", () => {
  const existing = [match("m1"), match("m2", { teamA: "C", teamB: "D", fieldId: "f2" })];
  it("reports only conflicts involving the candidate", () => {
    const candidate = match("new", { teamA: "A", teamB: "E", fieldId: "f3", startsAt: at(9, 30), endsAt: at(10, 30) });
    expect(findConflictsForCandidate(existing, candidate)).toEqual([
      { type: "team_overlap", matchIds: ["m1", "new"], teamId: "A" },
    ]);
  });
  it("treats an edit of an existing match as a replacement, not a self-conflict", () => {
    const moved = match("m1", { startsAt: at(11), endsAt: at(12) });
    expect(findConflictsForCandidate(existing, moved)).toEqual([]);
  });
});
