import "server-only";
import { createClient } from "@supabase/supabase-js";
import { cacheLife, cacheTag } from "next/cache";
import { getSupabaseEnv } from "@/lib/supabase/env";
import { DEFAULT_SETTINGS, normalizeSettings, type PlatformSettings } from "./schema";

export const PLATFORM_SETTINGS_TAG = "platform-settings";

// The settings are public and the same for everyone: read with the anonymous key (no session), cached, refreshed on save.
// Before migration 0029 (no table) the defaults apply.
export async function loadPlatformSettings(): Promise<PlatformSettings> {
  "use cache";
  cacheLife("minutes");
  cacheTag(PLATFORM_SETTINGS_TAG);
  try {
    const { url, anonKey } = getSupabaseEnv();
    const client = createClient(url, anonKey, { auth: { persistSession: false } });
    let { data, error } = await client.from("platform_settings").select("brand_color, ai_proposal_count, ai_daily_limit, logo_version").maybeSingle();
    // before migration 0030 there is no ai_daily_limit column: read the rest
    if (error?.code === "42703") ({ data, error } = await client.from("platform_settings").select("brand_color, ai_proposal_count, logo_version").maybeSingle());
    return error ? DEFAULT_SETTINGS : normalizeSettings(data);
  } catch {
    return DEFAULT_SETTINGS;
  }
}
