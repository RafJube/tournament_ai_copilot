import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// The desired end of a tournament (migration 0013). Read on its own so that a database without the column yet
// (error 42703) keeps every screen working: it simply means "no wish".
export async function loadEndsAt(supabase: SupabaseClient, tournamentId: string): Promise<string | null> {
  const { data, error } = await supabase.from("tournaments").select("ends_at").eq("id", tournamentId).maybeSingle();
  if (error) return null;
  return (data?.ends_at as string | null | undefined) ?? null;
}

// Optional columns read together (migrations 0013 and 0015): the desired end and the overall-ranking choice.
// A database without them yet answers with the defaults (no wish, no overall ranking).
export async function loadTournamentExtras(supabase: SupabaseClient, tournamentId: string): Promise<{ endsAt: string | null; showOverallRanking: boolean }> {
  const both = await supabase.from("tournaments").select("ends_at, show_overall_ranking").eq("id", tournamentId).maybeSingle();
  if (!both.error) return { endsAt: (both.data?.ends_at as string | null | undefined) ?? null, showOverallRanking: both.data?.show_overall_ranking === true };
  return { endsAt: await loadEndsAt(supabase, tournamentId), showOverallRanking: false };
}
