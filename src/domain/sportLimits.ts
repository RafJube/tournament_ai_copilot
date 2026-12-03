import { scoringProfile, unsupportedOverallCriteria, unsupportedTiebreakers } from "./sportDefinition";
import { z } from "zod";
import { resolveRules } from "./rules";

// General rules of a sport = default values (disciplines.default_rules) + allowed ranges (disciplines.rule_limits).
// A limit key is a path in the rules, e.g. "match_duration_minutes" or "scoring.sets_to_win".
// Pure functions, no sport is hard-coded: everything comes from data edited by the platform admin.
// They will also validate the AI "format proposals" (the AI never decides what is allowed).

const MAX_LIMITS = 30;
const KEY_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;

const limitSchema = z
  .object({ min: z.number().finite().optional(), max: z.number().finite().optional() })
  .strict()
  .refine((limit) => limit.min !== undefined || limit.max !== undefined, { message: "min_or_max_required" })
  .refine((limit) => limit.min === undefined || limit.max === undefined || limit.min <= limit.max, { message: "min_above_max" });

export const ruleLimitsSchema = z
  .record(z.string().max(60).regex(KEY_PATTERN), limitSchema)
  .refine((limits) => Object.keys(limits).length <= MAX_LIMITS, { message: "too_many_limits" });

export type RuleLimits = z.infer<typeof ruleLimitsSchema>;

export type LimitViolation = { key: string; value: number | null; min?: number; max?: number };

function getPath(source: unknown, path: string): unknown {
  let current: unknown = source;
  for (const part of path.split(".")) {
    if (typeof current !== "object" || current === null || Array.isArray(current)) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

// Every limited setting that is present in `rules` must be a number inside its range.
// A setting that is absent is not a violation here (the rules schema decides what is required).
export function checkWithinLimits(rules: unknown, limits: RuleLimits): LimitViolation[] {
  const violations: LimitViolation[] = [];
  for (const [key, { min, max }] of Object.entries(limits)) {
    const value = getPath(rules, key);
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isFinite(value)) {
      violations.push({ key, value: null, min, max });
    } else if ((min !== undefined && value < min) || (max !== undefined && value > max)) {
      violations.push({ key, value, min, max });
    }
  }
  return violations;
}

export type SportRulesResult =
  | { ok: true; limits: RuleLimits }
  | { ok: false; issue: "defaults_invalid" | "limits_invalid" | "defaults_out_of_limits" | "tiebreakers_unsupported" | "overall_invalid"; violations?: LimitViolation[] };

// What an admin may save for a sport: the defaults must be a valid rule set, the limits well formed,
// and the defaults must respect their own limits (otherwise every new tournament would start invalid).
export function validateSportRules(defaultRules: unknown, ruleLimits: unknown): SportRulesResult {
  let resolved;
  try {
    resolved = resolveRules(defaultRules, {});
  } catch {
    return { ok: false, issue: "defaults_invalid" };
  }
  // a tie-breaker the sport cannot compute from what it records would be silently ignored: refuse it instead
  const profile = scoringProfile(resolved);
  if (unsupportedTiebreakers(profile, resolved.standings.tiebreakers).length > 0) return { ok: false, issue: "tiebreakers_unsupported" };
  // the overall-ranking criteria must exist, and there must be at least one
  const overall = resolved.standings.overall_ranking;
  if (overall.length === 0 || unsupportedOverallCriteria(overall, profile).length > 0) return { ok: false, issue: "overall_invalid" };
  const limits = ruleLimitsSchema.safeParse(ruleLimits);
  if (!limits.success) return { ok: false, issue: "limits_invalid" };
  const violations = checkWithinLimits(resolved, limits.data);
  if (violations.length > 0) return { ok: false, issue: "defaults_out_of_limits", violations };
  return { ok: true, limits: limits.data };
}
