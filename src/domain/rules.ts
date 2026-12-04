import { z } from "zod";
import { MAX_POOLS } from "./pools";
import { MAX_ROUNDS } from "./rounds";

// Sport-agnostic rules. Sport specifics (e.g. volleyball sets) live in data (disciplines.default_rules),
// never in code. `scoring` is kept open: only the engine parts that need it will read it later.
export const rulesSchema = z.object({
  format: z.enum(["round_robin"]).default("round_robin"),
  pool_count: z.number().int().min(1).default(1),
  match_duration_minutes: z.number().int().min(1).max(600),
  break_minutes: z.number().int().min(0).max(240).default(0),
  scoring: z.object({ type: z.string() }).catchall(z.unknown()).optional(),
  // the rounds (tours) of the tournament; see rounds.ts. `count` null = "I don't know" (left to the AI: until it decides, one round
  // of pools); `list[i]` describes round i + 1 (type, pools, qualifiers per pool for the next round, brackets); null = "I don't know".
  rounds: z
    .object({
      count: z.number().int().min(1).max(MAX_ROUNDS).nullable().default(1),
      list: z
        .array(
          z.object({
            type: z.enum(["pools", "knockout"]).nullable().default(null),
            pools: z.number().int().min(1).max(MAX_POOLS).nullable().default(null),
            qualifiers: z.number().int().min(1).max(16).nullable().default(null),
            brackets: z.union([z.literal(1), z.literal(2)]).nullable().default(null),
            // direct elimination: number of teams the bracket starts with (a power of two: 4 = semi-finals, 8 = quarter-finals...)
            size: z.number().int().min(2).max(64).nullable().default(null),
          }),
        )
        .max(MAX_ROUNDS)
        .default([]),
    })
    .default({ count: 1, list: [] }),
  standings: z
    .object({
      win: z.number().default(3),
      draw: z.number().default(1),
      loss: z.number().default(0),
      tiebreakers: z.array(z.string()).default([]),
      head_to_head: z.enum(["mini_table", "points"]).default("mini_table"),
      // order of the criteria of the OVERALL ranking of the whole tournament (see sportDefinition.ts)
      overall_ranking: z.array(z.string()).default(["points", "difference"]),
    })
    .default({ win: 3, draw: 1, loss: 0, tiebreakers: [], head_to_head: "mini_table", overall_ranking: ["points", "difference"] }),
});

export type Rules = z.infer<typeof rulesSchema>;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepMerge(base: Record<string, unknown>, override: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    const current = result[key];
    result[key] = isPlainObject(current) && isPlainObject(value) ? deepMerge(current, value) : value;
  }
  return result;
}

// tournament rules override the discipline defaults (nested objects are merged, arrays replaced).
// Throws a ZodError if the merged result is not a valid rule set.
export function resolveRules(disciplineDefaults: unknown, tournamentRules: unknown): Rules {
  const base = isPlainObject(disciplineDefaults) ? disciplineDefaults : {};
  const override = isPlainObject(tournamentRules) ? tournamentRules : {};
  return rulesSchema.parse(deepMerge(base, override));
}
