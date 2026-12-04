"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth/guards";
import { PLATFORM_SETTINGS_TAG } from "@/lib/platform/settings";
import { detectLogoType, LOGO_MAX_BYTES, platformSettingsSchema } from "@/lib/platform/schema";
import { createClient } from "@/lib/supabase/server";

// Platform admin only: requireAdmin() re-checks the role, RLS (platform_settings_update) has the last word.
export async function updatePlatformSettings(formData: FormData) {
  await requireAdmin();
  const parsed = platformSettingsSchema.safeParse({ brandColor: formData.get("brandColor") ?? undefined, aiProposalCount: formData.get("aiProposalCount") ?? undefined, aiDailyLimit: formData.get("aiDailyLimit") ?? undefined, maxTournaments: formData.get("maxTournaments") ?? undefined });
  if (!parsed.success) redirect("/dashboard?tab=admin&sub=config&error=invalid");
  const supabase = await createClient();
  const values = { brand_color: parsed.data.brandColor.toUpperCase(), ai_proposal_count: parsed.data.aiProposalCount, updated_at: new Date().toISOString() };
  let { data, error } = await supabase.from("platform_settings").update({ ...values, ai_daily_limit: parsed.data.aiDailyLimit, max_tournaments_per_account: parsed.data.maxTournaments }).eq("id", true).select("id");
  // before migrations 0030 / 0031 these limits cannot be saved: the rest still is
  if (error?.code === "42703" || error?.code === "PGRST204") ({ data, error } = await supabase.from("platform_settings").update({ ...values, ai_daily_limit: parsed.data.aiDailyLimit }).eq("id", true).select("id"));
  if (error?.code === "42703" || error?.code === "PGRST204") ({ data, error } = await supabase.from("platform_settings").update(values).eq("id", true).select("id"));
  if (error?.code === "42P01" || error?.code === "PGRST205") redirect("/dashboard?tab=admin&sub=config&error=needMigration");
  if (error || !data || data.length !== 1) redirect("/dashboard?tab=admin&sub=config&error=generic");
  revalidateTag(PLATFORM_SETTINGS_TAG, "max");
  revalidatePath("/", "layout");
  redirect("/dashboard?tab=admin&sub=config&saved=1");
}

// The logo: checked from its bytes (type and size), stored in the settings row as a data URL; its version changes the URL (cache).
export async function uploadLogo(formData: FormData) {
  await requireAdmin();
  const file = formData.get("logo");
  if (!(file instanceof File) || file.size === 0) redirect("/dashboard?tab=admin&sub=config&error=logoMissing");
  if (file.size > LOGO_MAX_BYTES) redirect("/dashboard?tab=admin&sub=config&error=logoTooBig");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = detectLogoType(bytes);
  if (!type) redirect("/dashboard?tab=admin&sub=config&error=logoType");
  return saveLogo(`data:${type};base64,${Buffer.from(bytes).toString("base64")}`);
}

export async function removeLogo() {
  await requireAdmin();
  return saveLogo(null);
}

async function saveLogo(data: string | null): Promise<never> {
  const supabase = await createClient();
  const { data: current, error: readError } = await supabase.from("platform_settings").select("logo_version").eq("id", true).maybeSingle();
  if (readError?.code === "42703" || readError?.code === "42P01" || readError?.code === "PGRST205") redirect("/dashboard?tab=admin&sub=config&error=needMigration");
  const { data: updated, error } = await supabase
    .from("platform_settings")
    .update({ logo_data: data, logo_version: data ? (current?.logo_version ?? 0) + 1 : 0, updated_at: new Date().toISOString() })
    .eq("id", true)
    .select("id");
  if (error || !updated || updated.length !== 1) redirect("/dashboard?tab=admin&sub=config&error=generic");
  revalidateTag(PLATFORM_SETTINGS_TAG, "max");
  revalidatePath("/", "layout");
  redirect("/dashboard?tab=admin&sub=config&saved=1");
}
