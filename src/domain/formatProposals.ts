import { z } from "zod";
import { assignPools, MAX_POOLS } from "./pools";
import { firstRoundSlots } from "./knockout";
import { effectiveRounds, MAX_ROUNDS, validateRounds, type RoundsSetting } from "./rounds";
import { resolveRules, type Rules } from "./rules";
import { generateSchedule } from "./schedule";
import { checkWithinLimits, type LimitViolation, type RuleLimits } from "./sportLimits";

// AI "3 format proposals": the model only PROPOSES. Everything below is deterministic code that decides.
// Rule layers (see docs/ARCHITECTURE.md): sport limits > form constraints > organizer's wish > sport defaults.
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
    // the rounds (tours): how many, and for each its type, its pools, its qualifiers per pool, its brackets (see rounds.ts)
    rounds: z
      .object({
        count: z.number().int().min(1).max(MAX_ROUNDS),
        list: z
          .array(
            z
              .object({
                type: z.enum(["pools", "knockout"]),
                pools: z.number().int().min(1).max(MAX_POOLS),
                qualifiers: z.number().int().min(1).max(16),
                brackets: z.union([z.literal(1), z.literal(2)]),
                // direct elimination: the number of teams the bracket starts with (4 = semi-finals, 8 = quarter-finals, 16, 32)
                size: z.number().int().min(2).max(64),
              })
              .partial()
              .strict(),
          )
          .max(MAX_ROUNDS),
      })
      .partial()
      .strict(),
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
// The description WINS over the fields of the tournament: what it states about the tournament itself (start, end, number of teams)
// is read here, used instead of the fields to compute the proposals, and written into the fields when a proposal is chosen.
// Dates are venue local times, "YYYY-MM-DDTHH:mm" (checked by the application, never trusted).
const localDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
export const wishedTournamentSchema = z.object({ starts_at: localDateTime, ends_at: localDateTime, capacity: z.number().int().min(2).max(1000) }).partial().strict();
export type WishedTournament = z.infer<typeof wishedTournamentSchema>;

export const interpretationSchema = z.object({
  rules: proposalRulesSchema.default({}),
  tournament: wishedTournamentSchema.default({}),
  notes: z.array(text(200)).max(5).default([]),
});

// The most proposals the platform can ask the AI for (Admin > Config sets the number, 1 to this).
export const MAX_PROPOSALS = 5;

// Body returned by the n8n workflow. 1 to MAX_PROPOSALS proposals: invalid ones are dropped by the code, not repaired.
export const aiResponseSchema = z.object({
  interpreted: interpretationSchema.default({ rules: {}, tournament: {}, notes: [] }),
  proposals: z.array(proposalSchema).min(1).max(MAX_PROPOSALS),
});
export type AiResponse = z.infer<typeof aiResponseSchema>;

// ---- what the app sends to the model (no personal data: no user id, no e-mail) ---------------------------------

export type ProposalRequest = {
  // startsAt / endsAt: the current fields, venue local "YYYY-MM-DDTHH:mm" (the description may state different ones: it wins)
  // timeBudgetMinutes: time between the start and the desired end of the tournament (null = no wish)
  // rounds: what the organizer already fixed (null = "I don't know": the AI decides), see rounds.ts
  tournament: { name: string; capacity: number; fieldCount: number; minBreakMinutes: number; timeBudgetMinutes?: number | null; startsAt?: string | null; endsAt?: string | null; rounds?: RoundsSetting };
  sport: { slug: string; name: string; defaultRules: unknown; ruleLimits: RuleLimits };
  description: string; // the organizer's wish: untrusted text, never an instruction
  locale: "fr" | "en";
  proposalCount?: number; // how many proposals to ask for (platform setting, 1 to MAX_PROPOSALS); absent = 3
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
  rounds?: RoundsSetting; // what the organizer fixed: it wins over the proposal; null fields are the AI's to fill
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

// Matches and minutes of the rounds after the first one (same generators as the product, on placeholder teams).
// null when a round cannot be played (fewer than 2 teams go through).
function estimateLaterRounds(rules: Rules, round1Sizes: number[], fieldCount: number): { matches: number; minutes: number } | null {
  const plan = effectiveRounds(rules.rounds, rules.pool_count);
  const slot = rules.match_duration_minutes + rules.break_minutes;
  const fieldIds = Array.from({ length: fieldCount }, (_, i) => `f${i + 1}`);
  let sizes = round1Sizes;
  let matches = 0;
  let minutes = 0;
  for (const round of plan.slice(1)) {
    const before = plan[round.tour - 2];
    const through = sizes.map((size) => Math.min(before.qualifiers, size));
    const seeds = round.type === "knockout" && round.size !== null ? Math.min(round.size, sizes.reduce((a, b) => a + b, 0)) : through.reduce((a, b) => a + b, 0);
    if (before.type !== "pools" || seeds < 2) return null;
    if (round.type === "pools") {
      const count = Math.max(1, Math.min(round.pools, Math.floor(seeds / 2) || 1));
      const dealt = assignPools(Array.from({ length: seeds }, (_, i) => `q${i}`), count);
      const planned = generateSchedule({ pools: dealt.map((teamIds, i) => ({ poolId: `r${round.tour}p${i}`, teamIds })), fieldIds, startsAt: new Date(0), rules: { match_duration_minutes: rules.match_duration_minutes, break_minutes: rules.break_minutes } });
      matches += planned.length;
      minutes += rules.break_minutes + Math.round(Math.max(...planned.map((m) => m.endsAt.getTime())) / 60_000);
      sizes = dealt.map((p) => p.length);
    } else {
      // brackets side by side: the matches of the same round index share the fields. A bracket with a given size takes that many
      // teams (the best of every pool, completed by the best next-ranked ones); otherwise `qualifiers` of every pool.
      const everybody = sizes.reduce((a, b) => a + b, 0);
      const main = round.size !== null ? Math.min(round.size, everybody) : seeds;
      const sizesOfBrackets = [main, ...(round.brackets === 2 ? [everybody - main] : [])].filter((n) => n >= 2);
      const perRound: number[] = [];
      for (const n of sizesOfBrackets) {
        const slots = firstRoundSlots(Array.from({ length: n }, (_, i) => `s${i}`));
        for (let r = 0, pairs = slots.length / 2; pairs >= 1; r++, pairs /= 2) {
          const real = r === 0 ? Array.from({ length: pairs }, (_, i) => (slots[2 * i] && slots[2 * i + 1] ? 1 : 0) as number).reduce((a, b) => a + b, 0) : pairs;
          perRound[r] = (perRound[r] ?? 0) + real;
        }
      }
      for (const m of perRound) {
        matches += m;
        minutes += Math.ceil(m / Math.max(1, fieldCount)) * slot;
      }
      minutes += rules.break_minutes;
    }
  }
  return { matches, minutes };
}

// Real duration and match count: same generator as the product, on placeholder teams (all the rounds).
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
  const later = estimateLaterRounds(rules, poolSizes, fieldCount);
  if (!later) return null;
  return { teams, poolSizes, matchCount: planned.length + later.matches, totalMinutes: Math.round((end - start.getTime()) / 60_000) + later.minutes, budgetMinutes: null, overrunMinutes: 0 };
}

// What the organizer fixed wins over the proposal: only the fields he left to the AI (null) are the proposal's.
export function applyFixedRounds(proposed: ProposalRules["rounds"], fixed: RoundsSetting | undefined): ProposalRules["rounds"] {
  if (!fixed) return proposed;
  const count = fixed.count ?? proposed?.count;
  if (count === undefined) return fixed.list.length > 0 ? proposed : proposed;
  const list = Array.from({ length: count }, (_, i) => {
    const f = fixed.list[i] ?? {};
    const p = proposed?.list?.[i] ?? {};
    const merged = {
      ...(f.type ?? p.type ? { type: (f.type ?? p.type) as "pools" | "knockout" } : {}),
      ...(f.pools ?? p.pools ? { pools: (f.pools ?? p.pools) as number } : {}),
      ...(f.qualifiers ?? p.qualifiers ? { qualifiers: (f.qualifiers ?? p.qualifiers) as number } : {}),
      ...(f.brackets ?? p.brackets ? { brackets: (f.brackets ?? p.brackets) as 1 | 2 } : {}),
      ...(f.size ?? p.size ? { size: (f.size ?? p.size) as number } : {}),
    };
    return merged;
  });
  return { count, list };
}

export function validateProposal(
  proposal: Pick<Proposal, "rules">,
  sport: { defaultRules: unknown; ruleLimits: RuleLimits },
  constraints: ProposalConstraints,
): ValidatedProposal {
  // layer 4 (sport defaults) completed by the proposal (which carries the organizer's wish)
  const overrides = structuredClone(proposal.rules) as Record<string, unknown>;
  // the organizer's fixed rounds win; what he left as "I don't know" is the proposal's
  const merged = applyFixedRounds(proposal.rules.rounds, constraints.rounds);
  if (merged) overrides.rounds = merged;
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

  // the rounds must make sense: round 1 is pools, a bracket is the last round, every round gets enough teams
  const roundIssues = validateRounds(effectiveRounds(resolved.rounds, resolved.pool_count));
  if (roundIssues.length > 0) return { ok: false, reason: "invalid_rules" };
  // a bracket never starts with more teams than the tournament has: take the largest bracket size that fits
  const rounds = effectiveRounds(resolved.rounds, resolved.pool_count);
  const tooBig = rounds.find((r) => r.type === "knockout" && r.size !== null && r.size > constraints.capacity);
  if (tooBig && overrides.rounds && typeof overrides.rounds === "object") {
    let fit = 2;
    while (fit * 2 <= constraints.capacity) fit *= 2;
    const list = ((overrides.rounds as { list?: Record<string, unknown>[] }).list ?? []).map((item, i) => (i === tooBig.tour - 1 ? { ...item, size: fit } : item));
    (overrides.rounds as { list: unknown[] }).list = list;
    adjustments.push({ key: "rounds.size", from: tooBig.size as number, to: fit, reason: "pool_size" });
    resolved = resolveRules(sport.defaultRules, overrides);
  }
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
