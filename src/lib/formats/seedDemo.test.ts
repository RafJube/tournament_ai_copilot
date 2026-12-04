import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildLaterRounds, effectiveRounds, estimateFeasibility, resolveRules, sourceKey } from "@/domain";
import { storedResultSchema } from "@/lib/formats/pipeline";

// The demo seed writes by hand what the application would compute: keep the two in agreement.
const seed = readFileSync(new URL("../../../supabase/seed_demo_tournaments.sql", import.meta.url), "utf8");
const stored = JSON.parse(seed.slice(seed.indexOf("$json$") + 6, seed.lastIndexOf("$json$")));
const basketball = { match_duration_minutes: 15, break_minutes: 5, scoring: { type: "score", points_to_win: 21 } };

describe("demo seed: Le Tournoi du Pull Request", () => {
  it("stores a result the application can read", () => {
    expect(storedResultSchema.safeParse(stored).success).toBe(true);
  });
  it("has feasibility numbers that are the ones the code computes (12 teams, 2 fields)", () => {
    const result = storedResultSchema.parse(stored);
    for (const proposal of result.accepted) {
      const computed = estimateFeasibility(resolveRules(basketball, proposal.overrides), 12, 2)!;
      expect({ poolSizes: proposal.feasibility.poolSizes, matchCount: proposal.feasibility.matchCount, totalMinutes: proposal.feasibility.totalMinutes })
        .toEqual({ poolSizes: computed.poolSizes, matchCount: computed.matchCount, totalMinutes: computed.totalMinutes });
    }
  });
  it("plans the bracket the way the code does (1/4 finals: 8 teams of 3 pools, the 2 best 3rds included)", () => {
    const first = storedResultSchema.parse(stored).accepted[0];
    const rounds = effectiveRounds(resolveRules(basketball, first.overrides).rounds, 3);
    const plan = buildLaterRounds({ rounds, firstRoundPoolSizes: [4, 4, 4], firstRoundEnd: new Date(0), fieldIds: ["f1", "f2"], matchMinutes: 15, breakMinutes: 5 })!;
    const bySlot = plan.matches.map((m) => `${m.round}/${m.slot}: ${sourceKey(m.sourceA)} v ${sourceKey(m.sourceB)}`).sort();
    // the same pairings as the seed (seed_bracket): 1st A v 2nd best 3rd, 2nd A v 2nd B, 1st B v best 3rd, 1st C v 2nd C; semi-finals; final
    expect(bySlot).toEqual([
      "0/0: rank:1:0:1 v best:1:3:2",
      "0/1: rank:1:0:2 v rank:1:1:2",
      "0/2: rank:1:1:1 v best:1:3:1",
      "0/3: rank:1:2:1 v rank:1:2:2",
      "1/0: win:2:1:0:0 v win:2:1:0:1",
      "1/1: win:2:1:0:2 v win:2:1:0:3",
      "2/0: win:2:1:1:0 v win:2:1:1:1",
    ].sort());
  });
});

describe("demo seed: Coupe du Compilateur (16 teams, main + consolation bracket)", () => {
  it("plans the final phase the way the code does", () => {
    const football = { match_duration_minutes: 20, break_minutes: 10, scoring: { type: "score" } };
    const rules = resolveRules(football, { pool_count: 4, rounds: { count: 2, list: [{ type: "pools" }, { type: "knockout", brackets: 2, size: 8 }] } });
    const plan = buildLaterRounds({ rounds: effectiveRounds(rules.rounds, 4), firstRoundPoolSizes: [4, 4, 4, 4], firstRoundEnd: new Date(0), fieldIds: ["f1", "f2", "f3", "f4"], matchMinutes: 20, breakMinutes: 10 })!;
    const code = plan.matches.map((m) => `${m.bracket}/${m.round}/${m.slot}: ${sourceKey(m.sourceA)} v ${sourceKey(m.sourceB)}`).sort();
    // what seed_bracket_played writes: rank r0 (1 main, 3 consolation) of pools 0-3, then r0+1; positions 1-8, 4-5, 2-7, 3-6
    const rk = (pool: number, rank: number) => `rank:1:${pool}:${rank}`;
    const seed: string[] = [];
    for (const [b, r0] of [[1, 1], [2, 3]] as const) {
      seed.push(`${b}/0/0: ${rk(0, r0)} v ${rk(3, r0 + 1)}`, `${b}/0/1: ${rk(3, r0)} v ${rk(0, r0 + 1)}`, `${b}/0/2: ${rk(1, r0)} v ${rk(2, r0 + 1)}`, `${b}/0/3: ${rk(2, r0)} v ${rk(1, r0 + 1)}`);
      seed.push(`${b}/1/0: win:2:${b}:0:0 v win:2:${b}:0:1`, `${b}/1/1: win:2:${b}:0:2 v win:2:${b}:0:3`, `${b}/2/0: win:2:${b}:1:0 v win:2:${b}:1:1`);
    }
    expect(code).toEqual(seed.sort());
  });
});
