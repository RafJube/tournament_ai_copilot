import { z } from "zod";
import { assignPools, MAX_POOLS } from "./pools";
import { resolveRules, type Rules } from "./rules";
import { generateSchedule } from "./schedule";
import { checkWithinLimits, type LimitViolation, type RuleLimits } from "./sportLimits";

// AI "3 format proposals": the model only PROPOSES. Everything below is deterministic code that decides.
// Rule layers (see ARCHITECTURE.md): sport limits > form constraints > organizer's wish > sport defaults.
// - the model's JSON is parsed with strict schemas (unknown keys are rejected: nothing arbitrary reaches the rules);
// - values outside the sport limits are brought back to the nearest allowed value, and the change is reported;
// - the organizer's minimum break is a floor; pool count is capped so every pool has at least 2 teams;
// - the duration is computed with the real schedule generator, not estimated by the model.

// ---- what the model may set (a closed list: the sport decides the scoring type, not the AI) -----------------

export const proposalRulesSchema = z
  .object({
    pool_count: z.number().int().min(1).max(MAX_POOLS),
    match_duration_minutes: z.number().int().min(1).max(600),
    break_minutes: z.number().int().min(0).max(240),
    scoring: z
      .object({
        sets_to_win: z.number().int().min(1).max(9),
        points_per_set: z.number().int().min(1).max(100),
        points_to_win: z.number().int().min(1).max(100),
      })
      .partial()
      .strict(),
  })
  .partial()
  .strict();
export type ProposalRules = z.infer<typeof proposalRulesSchema>;

const text = (max: number) => z.string().trim().min(1).max(max);

export const proposalSchema = z.object({
  title: text(80),
  summary: text(400),
  rules: proposalRulesSchema,
  wish_fit: z.enum(["full", "partial", "alternative"]),
  deviations: z.array(text(200)).max(5).default([]),
});
export type Proposal = z.infer<typeof proposalSchema>;

// What the model understood of the organizer's description, shown to the organizer for confirmation.
// Informational only: an OMITTED part is tolerated (empty), a part with unknown keys or invalid values is still refused,
// and a missing interpretation never discards proposals that are valid on their own.
export const interpretationSchema = z.object({
  rules: proposalRulesSchema.default({}),
  notes: z.array(text(200)).max(5).default([]),
});

// Body returned by the n8n workflow. 1 to 3 proposals: invalid ones are dropped by the code, not repaired.
export const aiResponseSchema = z.object({
  interpreted: interpretationSchema.default({ rules: {}, notes: [] }),
  proposals: z.array(proposalSchema).min(1).max(3),
});
export type AiResponse = z.infer<typeof aiResponseSchema>;

// ---- what the app sends to the model (no personal data: no user id, no e-mail) ---------------------------------

export type ProposalRequest = {
  // timeBudgetMinutes: time between the start and the desired end of the tournament (null = no wish)
  tournament: { name: string; capacity: number; fieldCount: number; minBreakMinutes: number; timeBudgetMinutes?: number | null };
  sport: { slug: string; name: string; defaultRules: unknown; ruleLimits: RuleLimits };
  description: string; // the organizer's wish: untrusted text, never an instruction
  locale: "fr" | "en";
};

// ---- deterministic validation --------------------------------------------------------------------------------

export type Adjustment = {
  key: string;
  from: number;
  to: number;
  reason: "sport_limit" | "minimum_break" | "pool_size";
};

// budgetMinutes / overrunMinutes: how the real duration compares with the time the organizer wants (0 = it fits)
export type Feasibility = { teams: number; poolSizes: number[]; matchCount: number; totalMinutes: number; budgetMinutes: number | null; overrunMinutes: number };

export type ProposalConstraints = {
  capacity: number; // teams the format must work for (the maximum)
  fieldCount: number;
  minBreakMinutes: number;
  timeBudgetMinutes?: number | null; // desired end - start; a proposal that takes longer is flagged, not refused
};

export type ValidatedProposal =
  | { ok: true; overrides: ProposalRules; rules: Rules; adjustments: Adjustment[]; feasibility: Feasibility }
  | { ok: false; reason: "invalid_rules" | "limits" | "infeasible"; violations?: LimitViolation[] };

function setPath(target: Record<string, unknown>, path: string, value: number): void {
  const parts = path.split(".");
  let current = target;
  for (const part of parts.slice(0, -1)) {
    const next = current[part];
    if (typeof next !== "object" || next === null || Array.isArray(next)) current[part] = {};
    current = current[part] as Record<string, unknown>;
  }
  current[parts[parts.length - 1]] = value;
}

function getNumber(source: unknown, path: string): number | undefined {
  let current: unknown = source;
  for (const part of path.split(".")) {
    if (typeof current !== "object" || current === null || Array.isArray(current)) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return typeof current === "number" ? current : undefined;
}

// Real duration and match count: same generator as the product, on placeholder teams.
export function estimateFeasibility(rules: Rules, teams: number, fieldCount: number): Feasibility | null {
  if (teams < 2 || fieldCount < 1) return null;
  const ids = Array.from({ length: teams }, (_, i) => `t${i + 1}`);
  const pools = assignPools(ids, rules.pool_count);
  const poolSizes = pools.map((p) => p.length);
  if (poolSizes.some((size) => size < 2)) return null;
  const start = new Date(0);
  const planned = generateSchedule({
    pools: pools.map((teamIds, i) => ({ poolId: `p${i + 1}`, teamIds })),
    fieldIds: Array.from({ length: fieldCount }, (_, i) => `f${i + 1}`),
    startsAt: start,
    rules: { match_duration_minutes: rules.match_duration_minutes, break_minutes: rules.break_minutes },
  });
  const end = Math.max(...planned.map((m) => m.endsAt.getTime()));
  return { teams, poolSizes, matchCount: planned.length, totalMinutes: Math.round((end - start.getTime()) / 60_000), budgetMinutes: null, overrunMinutes: 0 };
}

export function validateProposal(
  proposal: Pick<Proposal, "rules">,
  sport: { defaultRules: unknown; ruleLimits: RuleLimits },
  constraints: ProposalConstraints,
): ValidatedProposal {
  // layer 4 (sport defaults) completed by the proposal (which carries the organizer's wish)
  const overrides = structuredClone(proposal.rules) as Record<string, unknown>;
  let resolved: Rules;
  try {
    resolved = resolveRules(sport.defaultRules, overrides);
  } catch {
    return { ok: false, reason: "invalid_rules" };
  }
  const adjustments: Adjustment[] = [];
  const adjust = (key: string, to: number, reason: Adjustment["reason"]) => {
    const from = getNumber(resolved, key);
    if (from === undefined || from === to) return;
    adjustments.push({ key, from, to, reason });
    setPath(overrides, key, to);
  };

  // 1. sport limits: bring each limited value back to the nearest allowed one
  for (const violation of checkWithinLimits(resolved, sport.ruleLimits)) {
    if (violation.value === null) return { ok: false, reason: "limits", violations: [violation] };
    const to = violation.min !== undefined && violation.value < violation.min ? violation.min : (violation.max as number);
    adjust(violation.key, to, "sport_limit");
    resolved = resolveRules(sport.defaultRules, overrides);
  }
  // 2. the organizer's minimum break is a floor
  if (resolved.break_minutes < constraints.minBreakMinutes) {
    adjust("break_minutes", constraints.minBreakMinutes, "minimum_break");
    resolved = resolveRules(sport.defaultRules, overrides);
  }
  // 3. every pool needs at least 2 teams
  const maxPools = Math.floor(constraints.capacity / 2);
  if (maxPools < 1) return { ok: false, reason: "infeasible" };
  if (resolved.pool_count > maxPools) {
    adjust("pool_count", maxPools, "pool_size");
    resolved = resolveRules(sport.defaultRules, overrides);
  }
  // the adjustments above may have pushed a value out of another limit (e.g. minimum break above the sport maximum)
  const remaining = checkWithinLimits(resolved, sport.ruleLimits);
  if (remaining.length > 0) return { ok: false, reason: "limits", violations: remaining };

  const feasibility = estimateFeasibility(resolved, constraints.capacity, constraints.fieldCount);
  if (!feasibility) return { ok: false, reason: "infeasible" };
  const budget = constraints.timeBudgetMinutes ?? null;
  feasibility.budgetMinutes = budget;
  feasibility.overrunMinutes = budget === null ? 0 : Math.max(0, feasibility.totalMinutes - budget);
  return { ok: true, overrides: overrides as ProposalRules, rules: resolved, adjustments, feasibility };
}

export type ValidatedList = {
  accepted: { proposal: Proposal; result: Extract<ValidatedProposal, { ok: true }> }[];
  rejected: { proposal: Proposal; reason: Exclude<ValidatedProposal, { ok: true }>["reason"] }[];
  duplicates: number;
};

// Validates every proposal; proposals that end up with identical rules are shown once (the first one wins).
export function validateProposals(
  proposals: readonly Proposal[],
  sport: { defaultRules: unknown; ruleLimits: RuleLimits },
  constraints: ProposalConstraints,
): ValidatedList {
  const out: ValidatedList = { accepted: [], rejected: [], duplicates: 0 };
  const seen = new Set<string>();
  for (const proposal of proposals) {
    const result = validateProposal(proposal, sport, constraints);
    if (!result.ok) {
      out.rejected.push({ proposal, reason: result.reason });
      continue;
    }
    const fingerprint = JSON.stringify(result.rules);
    if (seen.has(fingerprint)) {
      out.duplicates++;
      continue;
    }
    seen.add(fingerprint);
    out.accepted.push({ proposal, result });
  }
  return out;
}
