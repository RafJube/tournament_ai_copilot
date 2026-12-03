import { z } from "zod";

// A JSON object typed in a textarea. Anything that is not a JSON object is rejected with 'invalid_json'.
const jsonObject = z.string().max(4000).transform((value, ctx) => {
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    // falls through to the issue below
  }
  ctx.addIssue({ code: "custom", message: "invalid_json" });
  return z.NEVER;
});

// An empty limits field means "no limit".
const emptyToEmptyObject = (value: unknown) => (typeof value === "string" && value.trim() === "" ? "{}" : value);

const sportFields = z.object({
  name: z.string().trim().min(1).max(80),
  defaultRules: jsonObject,
  ruleLimits: z.preprocess(emptyToEmptyObject, jsonObject),
});

// The slug is the sport's stable identifier: chosen at creation, never edited afterwards.
export const createSportSchema = sportFields.extend({ slug: z.string().trim().regex(/^[a-z0-9-]{2,40}$/) });
export const updateSportSchema = sportFields.extend({ id: z.guid() });

export type SportErrorKey =
  | "invalid"
  | "invalidJson"
  | "defaultsInvalid"
  | "limitsInvalid"
  | "outOfLimits"
  | "tiebreakersUnsupported"
  | "overallInvalid"
  | "slugTaken"
  | "generic";

export const SPORT_ERROR_KEYS: SportErrorKey[] = [
  "invalid", "invalidJson", "defaultsInvalid", "limitsInvalid", "outOfLimits", "tiebreakersUnsupported", "overallInvalid", "slugTaken", "generic",
];

// Zod failure -> message key: malformed JSON is told apart from other invalid input.
export function sportParseErrorKey(error: z.ZodError): SportErrorKey {
  return error.issues.some((issue) => issue.message === "invalid_json") ? "invalidJson" : "invalid";
}

export function sportDbErrorKey(error: { code?: string }): SportErrorKey {
  return error.code === "23505" ? "slugTaken" : "generic";
}
