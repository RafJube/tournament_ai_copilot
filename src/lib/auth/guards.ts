import "server-only";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type TournamentRole = "organizer" | "team_manager";

// Identity comes from the Supabase Auth server (getUser), never from client-provided data.
export async function getCurrentUser() {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return data.user;
}

export async function requireUser(nextPath?: string) {
  const user = await getCurrentUser();
  if (!user) {
    redirect(nextPath ? `/login?next=${encodeURIComponent(nextPath)}` : "/login");
  }
  return user;
}

// Roles are read from the database (SQL helper functions), the single source of truth shared with RLS.
export async function requireAdmin() {
  const user = await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("is_platform_admin");
  if (error || data !== true) notFound();
  return user;
}

// 'organizer' also accepts the platform admin (same rule as RLS: is_tournament_organizer).
// Missing role => 404, so the existence of a tournament is not revealed.
export async function requireTournamentRole(tournamentId: string, role: TournamentRole) {
  const user = await requireUser();
  const supabase = await createClient();

  if (role === "organizer") {
    const { data, error } = await supabase.rpc("is_tournament_organizer", { p_tournament_id: tournamentId });
    if (error || data !== true) notFound();
  } else {
    const { data, error } = await supabase
      .from("tournament_members")
      .select("role")
      .eq("tournament_id", tournamentId)
      .eq("user_id", user.id)
      .eq("role", "team_manager")
      .maybeSingle();
    if (error || !data) notFound();
  }
  return user;
}
