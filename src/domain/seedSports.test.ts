import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateSportRules } from "./sportLimits";

// The sports shipped in supabase/seed_disciplines.sql must be usable as they are: valid default rules that
// respect their own limits. Parsed from the SQL file so the seed cannot drift from the engine rules.
const sql = readFileSync(join(process.cwd(), "supabase/seed_disciplines.sql"), "utf8");

const defaults = new Map<string, { slug: string; rules: unknown }>();
for (const m of sql.matchAll(/\('([0-9a-f-]{36})', '([a-z0-9-]+)', '[^']+', '(\{[\s\S]*?\})'::jsonb\)/g)) {
  defaults.set(m[1], { slug: m[2], rules: JSON.parse(m[3]) });
}
const limits = new Map<string, unknown>();
for (const m of sql.matchAll(/set rule_limits = '(\{[\s\S]*?\})'::jsonb where id = '([0-9a-f-]{36})'/g)) {
  limits.set(m[2], JSON.parse(m[1]));
}

describe("seed_disciplines.sql", () => {
  it("defines the 5 sports and a limit set for each", () => {
    expect([...defaults.values()].map((d) => d.slug).sort()).toEqual(["badminton", "basketball-3x3", "football-5", "handball", "volleyball"]);
    expect([...limits.keys()].sort()).toEqual([...defaults.keys()].sort());
  });
  it.each([...defaults.entries()])("%s: defaults are valid and within the limits", (id, { slug, rules }) => {
    const result = validateSportRules(rules, limits.get(id));
    expect(result, slug).toMatchObject({ ok: true });
  });
});
