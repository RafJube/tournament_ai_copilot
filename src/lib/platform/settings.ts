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
    // newer columns first; before migrations 0030 / 0031 they do not exist (42703): read what the database has
    let data: unknown = null;
    let error: { code?: string } | null = null;
    for (const columns of ["brand_color, ai_proposal_count, ai_daily_limit, max_tournaments_per_account, logo_version", "brand_color, ai_proposal_count, ai_daily_limit, logo_version", "brand_color, ai_proposal_count, logo_version"]) {
      ({ data, error } = await client.from("platform_settings").select(columns).maybeSingle());
      if (error?.code !== "42703") break;
    }
    return error ? DEFAULT_SETTINGS : normalizeSettings(data as Parameters<typeof normalizeSettings>[0]);
  } catch {
    return DEFAULT_SETTINGS;
  }
}
