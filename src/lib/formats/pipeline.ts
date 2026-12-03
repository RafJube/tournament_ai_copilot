import { z } from "zod";
import {
  aiResponseSchema,
  interpretationSchema,
  proposalRulesSchema,
  validateProposals,
  type AiResponse,
  type ProposalConstraints,
  type ProposalRequest,
  type ProposalRules,
} from "@/domain/formatProposals";
import { ruleLimitsSchema, checkWithinLimits, type RuleLimits } from "@/domain/sportLimits";

// ---- request sent to n8n -------------------------------------------------------------------------------------

export type RequestSource = {
  tournament: { name: string; capacity: number; rules: unknown; formatDescription: string | null; startsAt?: string | null; endsAt?: string | null };
  sport: { slug: string; name: string; defaultRules: unknown; ruleLimits: unknown };
  fieldCount: number;
  locale: "fr" | "en";
};

const breakFrom = (rules: unknown): number => {
  if (typeof rules !== "object" || rules === null) return 0;
  const value = (rules as Record<string, unknown>).break_minutes;
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
};

// Limits stored in the database are trusted data, but a malformed value must not break the screen: no limit then.
export function parseLimits(value: unknown): RuleLimits {
  const parsed = ruleLimitsSchema.safeParse(value);
  return parsed.success ? parsed.data : {};
}

// Minutes between the start and the desired end; null when there is no wish or the wish is not after the start.
export function timeBudget(startsAt?: string | null, endsAt?: string | null): number | null {
  if (!startsAt || !endsAt) return null;
  const minutes = Math.round((new Date(endsAt).getTime() - new Date(startsAt).getTime()) / 60_000);
  return Number.isFinite(minutes) && minutes > 0 ? minutes : null;
}

export function buildProposalRequest(source: RequestSource): ProposalRequest {
  return {
    tournament: {
      name: source.tournament.name,
      capacity: source.tournament.capacity,
      fieldCount: source.fieldCount,
      minBreakMinutes: breakFrom(source.tournament.rules),
      timeBudgetMinutes: timeBudget(source.tournament.startsAt, source.tournament.endsAt),
    },
    sport: {
      slug: source.sport.slug,
      name: source.sport.name,
      defaultRules: source.sport.defaultRules,
      ruleLimits: parseLimits(source.sport.ruleLimits),
    },
    description: source.tournament.formatDescription ?? "",
    locale: source.locale,
  };
}

export function constraintsFrom(request: ProposalRequest): ProposalConstraints {
  return {
    capacity: request.tournament.capacity,
    fieldCount: request.tournament.fieldCount,
    minBreakMinutes: request.tournament.minBreakMinutes,
    timeBudgetMinutes: request.tournament.timeBudgetMinutes ?? null,
  };
}

// ---- calling the n8n webhook ---------------------------------------------------------------------------------

export type WebhookFailure = "not_configured" | "unreachable" | "bad_status" | "invalid_output" | "invalid_response";
// `detail` (failures only) says which part of the answer was refused: field paths and error kinds, never the
// full content and never a secret. It is only shown to the platform admin.
// `interpretationOmitted`: the model left out the "what I understood" part (so "nothing understood" would be a lie).
export type WebhookResult = { ok: true; data: AiResponse; interpretationOmitted: boolean } | { ok: false; reason: WebhookFailure; detail?: string };

export function describeIssues(error: { issues: readonly { path: PropertyKey[]; message: string }[] }): string {
  return error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.map(String).join(".") || "(root)"}: ${issue.message}`)
    .join(" ; ")
    .slice(0, 300);
}

export type WebhookConfig = { url: string | undefined; secret: string | undefined; timeoutMs?: number; fetchImpl?: typeof fetch };

const MIN_SECRET_LENGTH = 32;

// Which setting is wrong (names only, never values): lets an admin fix the configuration without guessing.
export function webhookConfigIssue(config: Pick<WebhookConfig, "url" | "secret">): "url" | "secret" | null {
  if (!config.url) return "url";
  if (typeof config.secret !== "string" || config.secret.length < MIN_SECRET_LENGTH) return "secret";
  return null;
}

// Checked BEFORE a request row is created, so a missing configuration never costs an attempt of the daily quota.
export function isWebhookConfigured(config: Pick<WebhookConfig, "url" | "secret">): boolean {
  return webhookConfigIssue(config) === null;
}

// Fail closed: without a URL and a strong secret nothing is sent. The secret travels only in a header.
export async function callFormatWebhook(request: ProposalRequest, config: WebhookConfig): Promise<WebhookResult> {
  if (!isWebhookConfigured(config)) return { ok: false, reason: "not_configured" };
  const doFetch = config.fetchImpl ?? fetch;
  const { url, secret } = config as { url: string; secret: string };
  let response: Response;
  try {
    response = await doFetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Webhook-Secret": secret },
      body: JSON.stringify(request),
      cache: "no-store",
      signal: AbortSignal.timeout(config.timeoutMs ?? 60_000),
    });
  } catch {
    return { ok: false, reason: "unreachable" };
  }
  if (!response.ok) return { ok: false, reason: "bad_status" };
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { ok: false, reason: "invalid_response", detail: "answer is not JSON" };
  }
  if (typeof body === "object" && body !== null && (body as Record<string, unknown>).error === "invalid_output") {
    return { ok: false, reason: "invalid_output", detail: "the workflow could not read the model output as JSON" };
  }
  const parsed = aiResponseSchema.safeParse(body);
  if (!parsed.success) return { ok: false, reason: "invalid_response", detail: describeIssues(parsed.error) };
  const interpreted = (body as Record<string, unknown>).interpreted;
  const omitted = typeof interpreted !== "object" || interpreted === null || (interpreted as Record<string, unknown>).rules === undefined;
  return { ok: true, data: parsed.data, interpretationOmitted: omitted };
}

// ---- validated result stored in the database and shown to the organizer ---------------------------------------

const feasibilitySchema = z.object({
  teams: z.number(),
  poolSizes: z.array(z.number()),
  matchCount: z.number(),
  totalMinutes: z.number(),
  budgetMinutes: z.number().nullable().default(null),
  overrunMinutes: z.number().default(0),
});

export const storedResultSchema = z.object({
  interpreted: interpretationSchema,
  interpreted_violations: z.array(z.object({ key: z.string(), value: z.number().nullable(), min: z.number().optional(), max: z.number().optional() })).default([]),
  accepted: z.array(
    z.object({
      title: z.string(),
      summary: z.string(),
      wish_fit: z.enum(["full", "partial", "alternative"]),
      deviations: z.array(z.string()),
      overrides: proposalRulesSchema,
      adjustments: z.array(z.object({ key: z.string(), from: z.number(), to: z.number(), reason: z.enum(["sport_limit", "minimum_break", "pool_size"]) })),
      feasibility: feasibilitySchema,
    }),
  ),
  rejected_count: z.number(),
  duplicates: z.number(),
  interpretation_omitted: z.boolean().default(false),
});
export type StoredResult = z.infer<typeof storedResultSchema>;

// The code decides: only proposals that pass the deterministic validation reach the organizer.
export function buildStoredResult(ai: AiResponse, request: ProposalRequest, options: { interpretationOmitted?: boolean } = {}): StoredResult {
  const sport = { defaultRules: request.sport.defaultRules, ruleLimits: request.sport.ruleLimits };
  const list = validateProposals(ai.proposals, sport, constraintsFrom(request));
  return {
    interpreted: ai.interpreted,
    // what the organizer asked for outside the sport limits is flagged (the proposals were brought back inside)
    interpreted_violations: checkWithinLimits(ai.interpreted.rules, request.sport.ruleLimits),
    // the proposals that fit in the desired time come first (the order of the model is kept inside each group)
    accepted: [...list.accepted].sort((a, b) => Number(a.result.feasibility.overrunMinutes > 0) - Number(b.result.feasibility.overrunMinutes > 0)).map(({ proposal, result }) => ({
      title: proposal.title,
      summary: proposal.summary,
      wish_fit: proposal.wish_fit,
      deviations: proposal.deviations,
      overrides: result.overrides,
      adjustments: result.adjustments,
      feasibility: result.feasibility,
    })),
    rejected_count: list.rejected.length,
    duplicates: list.duplicates,
    interpretation_omitted: options.interpretationOmitted ?? false,
  };
}

// ---- applying a chosen proposal to the tournament rules -----------------------------------------------------

const isPlain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

// The tournament keeps its other rules (format, ...); the proposal's settings replace the same keys.
// `scoring` is merged one level deep so that settings the proposal does not mention are kept.
export function mergeProposalIntoRules(currentRules: unknown, overrides: ProposalRules): Record<string, unknown> {
  const current = isPlain(currentRules) ? currentRules : {};
  const { scoring, ...flat } = overrides;
  const merged: Record<string, unknown> = { ...current, ...flat };
  if (scoring && Object.keys(scoring).length > 0) {
    merged.scoring = { ...(isPlain(current.scoring) ? current.scoring : {}), ...scoring };
  }
  return merged;
}

export type FormatErrorKey = "notDraft" | "noCapacity" | "noFields" | "quota" | "notConfigured" | "unreachable" | "badOutput" | "noValid" | "stale" | "confirm" | "locked" | "rulesInvalid" | "nothingToPlan" | "conflict" | "generic";
export const FORMAT_ERROR_KEYS: FormatErrorKey[] = ["notDraft", "noCapacity", "noFields", "quota", "notConfigured", "unreachable", "badOutput", "noValid", "stale", "confirm", "locked", "rulesInvalid", "nothingToPlan", "conflict", "generic"];

export function webhookErrorKey(reason: WebhookFailure): FormatErrorKey {
  switch (reason) {
    case "not_configured": return "notConfigured";
    case "unreachable":
    case "bad_status": return "unreachable";
    default: return "badOutput";
  }
}

export function insertErrorKey(error: { message?: string }): FormatErrorKey {
  return error.message?.includes("ai_quota_reached") ? "quota" : "generic";
}
