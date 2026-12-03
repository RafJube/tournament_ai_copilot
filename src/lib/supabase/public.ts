import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { getSupabaseEnv } from "./env";

// Anonymous client: no user session, anon key only. Row Level Security therefore returns exactly what an
// anonymous visitor may see (public tournaments, public_teams view). Used by the n8n API: n8n never gets
// the service_role key and can never read more than a visitor can.
export function createPublicClient() {
  const { url, anonKey } = getSupabaseEnv();
  return createSupabaseClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
}
