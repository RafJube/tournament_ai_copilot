import { describe, expect, it } from "vitest";
import {
  aiResponseSchema,
  estimateFeasibility,
  proposalRulesSchema,
  validateProposal,
  validateProposals,
  type Proposal,
} from "./formatProposals";
import { resolveRules } from "./rules";

const volley = {
  match_duration_minutes: 45,
  break_minutes: 15,
  scoring: { type: "sets", sets_to_win: 2, points_per_set: 25, points_last_set: 15 },
};
const limits = {
  match_duration_minutes: { min: 20, max: 90 },
  break_minutes: { min: 5, max: 60 },
  pool_count: { min: 1, max: 8 },
  "scoring.sets_to_win": { min: 1, max: 3 },
};
const sport = { defaultRules: volley, ruleLimits: limits };
const constraints = { capacity: 16, fieldCount: 4, minBreakMinutes: 10 };

const proposal = (rules: unknown, extra: Partial<Proposal> = {}) =>
  ({ title: "Format", summary: "Résumé", rules, wish_fit: "full", deviations: [], ...extra }) as Proposal;

describe("proposalRulesSchema (what the model may set)", () => {
  it("accepts a partial set of known settings", () => {
    expect(proposalRulesSchema.safeParse({ pool_count: 4, scoring: { sets_to_win: 3 } }).success).toBe(true);
    expect(proposalRulesSchema.safeParse({}).success).toBe(true);
  });
  it.each([
    ["unknown top-level key", { format: "knockout" }],
    ["scoring type (the sport decides it)", { scoring: { type: "score" } }],
    ["unknown scoring key", { scoring: { hack: 1 } }],
    ["non-integer", { pool_count: 2.5 }],
    ["too many pools", { pool_count: 27 }],
    ["string number", { pool_count: "4" }],
    ["negative break", { break_minutes: -1 }],
    ["standings override", { standings: { win: 99 } }],
  ])("rejects %s", (_label, value) => {
    expect(proposalRulesSchema.safeParse(value).success).toBe(false);
  });
});

describe("aiResponseSchema", () => {
  const good = {
    interpreted: { rules: { pool_count: 4 }, notes: ["4 poules demandées"] },
    proposals: [proposal({ pool_count: 4 })],
  };
  it("accepts 1 to 5 proposals (the platform setting)", () => {
    expect(aiResponseSchema.safeParse(good).success).toBe(true);
    expect(aiResponseSchema.safeParse({ ...good, proposals: [] }).success).toBe(false);
    expect(aiResponseSchema.safeParse({ ...good, proposals: Array(6).fill(good.proposals[0]) }).success).toBe(false);
  });
  it("rejects a malformed answer and oversized text", () => {
    // the proposals are what matters: without them there is nothing to show (the interpretation alone is not enough)
    expect(aiResponseSchema.safeParse({ interpreted: good.interpreted }).success).toBe(false);
    expect(aiResponseSchema.safeParse({ ...good, proposals: [proposal({}, { title: "x".repeat(81) })] }).success).toBe(false);
    expect(aiResponseSchema.safeParse({ ...good, proposals: [proposal({}, { wish_fit: "perfect" as never })] }).success).toBe(false);
  });
  it("tolerates an omitted interpretation or an omitted part of it (informational only)", () => {
    const p = [proposal({ pool_count: 2 })];
    expect(aiResponseSchema.parse({ proposals: p }).interpreted).toEqual({ rules: {}, tournament: {}, notes: [] });
    expect(aiResponseSchema.parse({ interpreted: { notes: ["ok"] }, proposals: p }).interpreted).toEqual({ rules: {}, tournament: {}, notes: ["ok"] });
    expect(aiResponseSchema.parse({ interpreted: {}, proposals: p }).interpreted).toEqual({ rules: {}, tournament: {}, notes: [] });
  });
  it("reads what the description states about the tournament, and refuses anything else there", () => {
    const p = [proposal({ pool_count: 2 })];
    const ok = aiResponseSchema.parse({ interpreted: { tournament: { starts_at: "2027-06-12T09:00", capacity: 24 } }, proposals: p });
    expect(ok.interpreted.tournament).toEqual({ starts_at: "2027-06-12T09:00", capacity: 24 });
    expect(aiResponseSchema.safeParse({ interpreted: { tournament: { starts_at: "demain 9h" } }, proposals: p }).success).toBe(false);
    expect(aiResponseSchema.safeParse({ interpreted: { tournament: { venue: "Gymnase" } }, proposals: p }).success).toBe(false);
    expect(aiResponseSchema.safeParse({ interpreted: { tournament: { capacity: 1 } }, proposals: p }).success).toBe(false);
  });
  it("still refuses an interpretation with unknown keys or invalid values", () => {
    const p = [proposal({ pool_count: 2 })];
    expect(aiResponseSchema.safeParse({ interpreted: { rules: { format: "knockout" } }, proposals: p }).success).toBe(false);
    expect(aiResponseSchema.safeParse({ interpreted: { rules: { pool_count: "2" } }, proposals: p }).success).toBe(false);
    expect(aiResponseSchema.safeParse({ interpreted: "text", proposals: p }).success).toBe(false);
  });
  it("defaults deviations to an empty list", () => {
    const r = aiResponseSchema.parse({ interpreted: { rules: {} }, proposals: [{ title: "T", summary: "S", rules: {}, wish_fit: "full" }] });
    expect(r.proposals[0].deviations).toEqual([]);
    expect(r.interpreted.notes).toEqual([]);
  });
});

describe("estimateFeasibility", () => {
  const rules = resolveRules(volley, { pool_count: 4 });
  it("uses the real schedule generator: 16 teams, 4 pools of 4, 4 fields", () => {
    const f = estimateFeasibility(rules, 16, 4)!;
    expect(f.poolSizes).toEqual([4, 4, 4, 4]);
    expect(f.matchCount).toBe(24); // 4 pools x 6 matches
    // 24 matches over 4 fields = 6 slots of (45 + 15) minutes, minus the break after the last match
    expect(f.totalMinutes).toBe(6 * 60 - 15);
  });
  it("takes more slots with fewer fields", () => {
    const f = estimateFeasibility(rules, 16, 1)!;
    expect(f.matchCount).toBe(24);
    expect(f.totalMinutes).toBe(24 * 60 - 15); // 24 slots on a single field
  });
  it("returns null when a pool would have fewer than 2 teams or inputs are unusable", () => {
    expect(estimateFeasibility(resolveRules(volley, { pool_count: 9 }), 16, 4)).toBeNull();
    expect(estimateFeasibility(rules, 1, 4)).toBeNull();
    expect(estimateFeasibility(rules, 16, 0)).toBeNull();
  });
});

describe("validateProposal", () => {
  it("accepts a proposal inside every constraint, completing it with the sport defaults", () => {
    const r = validateProposal(proposal({ pool_count: 4, scoring: { sets_to_win: 3 } }), sport, constraints);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.adjustments).toEqual([]);
    expect(r.rules.pool_count).toBe(4);
    expect(r.rules.match_duration_minutes).toBe(45); // from the sport defaults
    expect(r.rules.scoring).toMatchObject({ type: "sets", sets_to_win: 3, points_per_set: 25 });
    expect(r.feasibility.matchCount).toBe(24);
  });

  it("brings a value outside the sport limits back to the nearest allowed one, and reports it", () => {
    const r = validateProposal(proposal({ pool_count: 4, scoring: { sets_to_win: 5 }, match_duration_minutes: 10 }), sport, constraints);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rules.scoring).toMatchObject({ sets_to_win: 3 });
    expect(r.rules.match_duration_minutes).toBe(20);
    expect(r.adjustments).toEqual(
      expect.arrayContaining([
        { key: "scoring.sets_to_win", from: 5, to: 3, reason: "sport_limit" },
        { key: "match_duration_minutes", from: 10, to: 20, reason: "sport_limit" },
      ]),
    );
    expect(r.overrides.scoring?.sets_to_win).toBe(3);
  });

  it("treats the organizer's minimum break as a floor", () => {
    const r = validateProposal(proposal({ pool_count: 2, break_minutes: 5 }), sport, constraints);
    expect(r.ok && r.rules.break_minutes).toBe(10);
    expect(r.ok && r.adjustments).toContainEqual({ key: "break_minutes", from: 5, to: 10, reason: "minimum_break" });
    // a longer break than the minimum is the proposal's right
    const longer = validateProposal(proposal({ break_minutes: 20 }), sport, constraints);
    expect(longer.ok && longer.rules.break_minutes).toBe(20);
  });

  it("caps the pool count so every pool keeps at least 2 teams", () => {
    const r = validateProposal(proposal({ pool_count: 8 }), sport, { ...constraints, capacity: 6 });
    expect(r.ok && r.rules.pool_count).toBe(3);
    expect(r.ok && r.adjustments).toContainEqual({ key: "pool_count", from: 8, to: 3, reason: "pool_size" });
  });

  it("rejects when nothing can be made feasible", () => {
    expect(validateProposal(proposal({}), sport, { ...constraints, capacity: 1 })).toEqual({ ok: false, reason: "infeasible" });
    expect(validateProposal(proposal({}), sport, { ...constraints, fieldCount: 0 })).toEqual({ ok: false, reason: "infeasible" });
  });

  it("rejects when the organizer's minimum break exceeds the sport's own maximum", () => {
    const r = validateProposal(proposal({}), sport, { ...constraints, minBreakMinutes: 90 });
    expect(r).toMatchObject({ ok: false, reason: "limits" });
  });

  it("rejects defaults the engine cannot use", () => {
    expect(validateProposal(proposal({}), { defaultRules: { break_minutes: 5 }, ruleLimits: {} }, constraints)).toEqual({ ok: false, reason: "invalid_rules" });
  });

  it("does not mutate its inputs", () => {
    const input = proposal({ pool_count: 20, scoring: { sets_to_win: 9 } });
    const copy = structuredClone(input);
    validateProposal(input, sport, constraints);
    expect(input).toEqual(copy);
  });

  it("works for a sport without limits", () => {
    const r = validateProposal(proposal({ pool_count: 2 }), { defaultRules: { match_duration_minutes: 20 }, ruleLimits: {} }, constraints);
    expect(r.ok).toBe(true);
  });
});

describe("validateProposals", () => {
  it("keeps valid proposals, drops rejected ones and shows identical rules once", () => {
    const list = validateProposals(
      [proposal({ pool_count: 4 }), proposal({ pool_count: 4 }), proposal({ pool_count: 2 }), proposal({}, { title: "Cassé" })],
      sport,
      { ...constraints, capacity: 16 },
    );
    expect(list.accepted.map((a) => a.result.rules.pool_count)).toEqual([4, 2, 1]);
    expect(list.duplicates).toBe(1);
    expect(list.rejected).toEqual([]);
  });
  it("reports the rejected ones with the reason", () => {
    const list = validateProposals([proposal({ pool_count: 2 })], sport, { ...constraints, capacity: 1 });
    expect(list.accepted).toEqual([]);
    expect(list.rejected).toHaveLength(1);
    expect(list.rejected[0].reason).toBe("infeasible");
  });
});

describe("rounds in the proposals", () => {
  const twoRounds = { pool_count: 4, rounds: { count: 2, list: [{ qualifiers: 2 }, { type: "knockout", brackets: 1 }] } };

  it("lets the model propose rounds when the organizer left them to the AI", () => {
    const result = validateProposal(proposal(twoRounds), sport, { ...constraints, rounds: { count: null, list: [] } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rules.rounds.count).toBe(2);
    // 4 pools of 4: the first 2 of each pool (8 teams) play a bracket of 7 matches, on top of the 24 pool matches
    expect(result.feasibility.matchCount).toBe(24 + 7);
  });
  it("makes the rounds longer than the pools alone", () => {
    const pools = estimateFeasibility(resolveRules(volley, { pool_count: 4 }), 16, 4);
    const both = estimateFeasibility(resolveRules(volley, twoRounds), 16, 4);
    expect(both!.totalMinutes).toBeGreaterThan(pools!.totalMinutes);
  });
  it("keeps what the organizer fixed, whatever the model proposes", () => {
    const result = validateProposal(proposal(twoRounds), sport, { ...constraints, rounds: { count: 1, list: [] } });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.rules.rounds.count).toBe(1);
  });
  it("fills only the fields left to the AI", () => {
    const fixed = { count: 2, list: [{ qualifiers: 3 }, { type: "knockout" as const }] };
    const result = validateProposal(proposal({ pool_count: 4, rounds: { count: 2, list: [{ qualifiers: 1 }, { type: "knockout", brackets: 2 }] } }), sport, { ...constraints, rounds: fixed });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rules.rounds.list[0].qualifiers).toBe(3); // the organizer's
    expect(result.rules.rounds.list[1].brackets).toBe(2); // the AI's: left open
  });
  it("refuses rounds that make no sense (a bracket before the last round)", () => {
    const bad = { pool_count: 4, rounds: { count: 3, list: [{}, { type: "knockout" }, {}] } };
    expect(validateProposal(proposal(bad), sport, { ...constraints, rounds: { count: null, list: [] } })).toEqual({ ok: false, reason: "invalid_rules" });
  });
  it("refuses a proposal where too few teams go through", () => {
    // capacity 2 = a single pool of 2 teams; 1 qualifier = a single team goes through: nobody to play the bracket
    const result = validateProposal(proposal({ pool_count: 1, rounds: { count: 2, list: [{ qualifiers: 1 }, { type: "knockout" }] } }), sport, { ...constraints, capacity: 2, rounds: { count: null, list: [] } });
    expect(result).toEqual({ ok: false, reason: "infeasible" });
  });

  describe("the size of the bracket (1/16, 1/8, 1/4, 1/2), chosen by the AI", () => {
    const sized = (size: number, pools = 4) => ({ pool_count: pools, rounds: { count: 2, list: [{ type: "pools", qualifiers: 2 }, { type: "knockout", brackets: 1, size }] } });
    it("accepts a bracket size and counts the matches of a complete bracket (16 teams, size 8: 24 pool matches + 7)", () => {
      const result = validateProposal(proposal(sized(8)), sport, { ...constraints, rounds: { count: null, list: [] } });
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.feasibility.matchCount).toBe(24 + 7);
    });
    it("a bigger bracket takes more matches (size 16 = 1/8 finals: 15 matches)", () => {
      const result = validateProposal(proposal(sized(16)), sport, { ...constraints, rounds: { count: null, list: [] } });
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.feasibility.matchCount).toBe(24 + 15);
    });
    it("brings the size back to what the teams allow (capacity 16: no 1/16 of 32 teams)", () => {
      const result = validateProposal(proposal(sized(32)), sport, { ...constraints, rounds: { count: null, list: [] } });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.rules.rounds.list[1].size).toBe(16);
      expect(result.adjustments).toContainEqual({ key: "rounds.size", from: 32, to: 16, reason: "pool_size" });
    });
    it("refuses a size that is not a power of two", () => {
      expect(validateProposal(proposal(sized(6)), sport, { ...constraints, rounds: { count: null, list: [] } })).toEqual({ ok: false, reason: "invalid_rules" });
    });
    it("keeps the size the organizer fixed", () => {
      const result = validateProposal(proposal(sized(16)), sport, { ...constraints, rounds: { count: 2, list: [{}, { type: "knockout", size: 4 }] } });
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.rules.rounds.list[1].size).toBe(4);
    });
  });
});
