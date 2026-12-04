"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { validateSportRules } from "@/domain/sportLimits";
import { requireAdmin } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import {
  createSportSchema,
  sportDbErrorKey,
  sportParseErrorKey,
  updateSportSchema,
  type SportErrorKey,
} from "@/lib/sports/schemas";

function sportRulesErrorKey(issue: "defaults_invalid" | "limits_invalid" | "defaults_out_of_limits" | "tiebreakers_unsupported" | "overall_invalid"): SportErrorKey {
  if (issue === "defaults_invalid") return "defaultsInvalid";
  if (issue === "limits_invalid") return "limitsInvalid";
  if (issue === "tiebreakers_unsupported") return "tiebreakersUnsupported";
  if (issue === "overall_invalid") return "overallInvalid";
  return "outOfLimits";
}

const BASE = "/dashboard"; // the sub-tab Sports of the Admin tab
const SUB = "tab=admin&sub=sports";
const field = (formData: FormData, key: string) => formData.get(key) ?? undefined;
const fail = (key: SportErrorKey, sportId?: string): never =>
  redirect(`${BASE}?${SUB}&error=${key}${sportId ? `&sport=${sportId}` : ""}`);

// Platform admin only: requireAdmin() re-checks the role on the server, RLS (disciplines_admin_write) has the last word.
export async function createSport(formData: FormData) {
  await requireAdmin();
  const parsed = createSportSchema.safeParse({
    slug: field(formData, "slug"),
    name: field(formData, "name"),
    defaultRules: field(formData, "defaultRules"),
    ruleLimits: field(formData, "ruleLimits"),
  });
  if (!parsed.success) fail(sportParseErrorKey(parsed.error));
  const input = parsed.data!;

  const check = validateSportRules(input.defaultRules, input.ruleLimits);
  if (!check.ok) fail(sportRulesErrorKey(check.issue));

  const supabase = await createClient();
  const { error } = await supabase
    .from("disciplines")
    .insert({ slug: input.slug, name: input.name, default_rules: input.defaultRules, rule_limits: input.ruleLimits });
  if (error) fail(sportDbErrorKey(error));

  revalidatePath(BASE);
  redirect(`${BASE}?${SUB}&saved=1`);
}

export async function updateSport(formData: FormData) {
  await requireAdmin();
  const parsed = updateSportSchema.safeParse({
    id: field(formData, "id"),
    name: field(formData, "name"),
    defaultRules: field(formData, "defaultRules"),
    ruleLimits: field(formData, "ruleLimits"),
  });
  if (!parsed.success) fail(sportParseErrorKey(parsed.error), typeof formData.get("id") === "string" ? String(formData.get("id")) : undefined);
  const input = parsed.data!;

  const check = validateSportRules(input.defaultRules, input.ruleLimits);
  if (!check.ok) fail(sportRulesErrorKey(check.issue), input.id);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("disciplines")
    .update({ name: input.name, default_rules: input.defaultRules, rule_limits: input.ruleLimits })
    .eq("id", input.id)
    .select("id");
  if (error) fail(sportDbErrorKey(error), input.id);
  if (!data || data.length !== 1) fail("generic", input.id);

  revalidatePath(BASE);
  redirect(`${BASE}?${SUB}&saved=${input.id}`);
}
