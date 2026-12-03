"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTournamentRole } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { forfeitWinnerScore, resolveRules } from "@/domain";
import { isFormatLocked } from "@/lib/tournaments/schemas";
import { forfeitSchema, reviewSchema, teamErrorKey } from "@/lib/teams/schemas";

export async function setTeamStatus(formData: FormData) {
  const parsed = reviewSchema.safeParse({
    teamId: formData.get("teamId"),
    tournamentId: formData.get("tournamentId"),
    status: formData.get("status"),
  });
  if (!parsed.success) redirect("/dashboard");
  const { teamId, tournamentId, status } = parsed.data;

  // server-side role check, then RLS and teams_guard (capacity) check again in the database
  await requireTournamentRole(tournamentId, "organizer");

  const supabase = await createClient();
  const base = `/organizer/${tournamentId}/teams`;
  // once the tournament has started (or is over) the review decisions are final (the database refuses them too)
  const { data: current } = await supabase.from("tournaments").select("status").eq("id", tournamentId).maybeSingle();
  if (current && isFormatLocked(current.status)) redirect(`${base}?error=started`);

  const { error } = await supabase
    .from("teams")
    .update({ status })
    .eq("id", teamId)
    .eq("tournament_id", tournamentId);

  if (error) redirect(`${base}?error=${teamErrorKey(error)}`);
  revalidatePath(base);
  redirect(base);
}

// A team forfeits for the rest of the tournament: its matches still to play (or in progress) are recorded as lost,
// the opponent getting the forfeit score of the sport. One transaction in the database (forfeit_team).
export async function forfeitTeam(formData: FormData) {
  const parsed = forfeitSchema.safeParse({
    teamId: formData.get("teamId"),
    tournamentId: formData.get("tournamentId"),
    confirm: formData.get("confirm"),
  });
  const tournamentId = typeof formData.get("tournamentId") === "string" ? String(formData.get("tournamentId")) : "";
  if (!parsed.success) redirect(tournamentId ? `/organizer/${tournamentId}/teams?error=forfeitConfirm` : "/dashboard");
  const { teamId } = parsed.data;
  await requireTournamentRole(parsed.data.tournamentId, "organizer");

  const base = `/organizer/${parsed.data.tournamentId}/teams`;
  const supabase = await createClient();
  const { data: tournament } = await supabase
    .from("tournaments")
    .select("rules, disciplines(default_rules)")
    .eq("id", parsed.data.tournamentId)
    .maybeSingle();
  if (!tournament) redirect("/dashboard");
  const discipline = Array.isArray(tournament.disciplines) ? tournament.disciplines[0] : tournament.disciplines;
  let winnerScore: number;
  try {
    winnerScore = forfeitWinnerScore(resolveRules(discipline?.default_rules, tournament.rules));
  } catch {
    redirect(`${base}?error=generic`);
  }

  const { data, error } = await supabase.rpc("forfeit_team", { p_team_id: teamId, p_winner_score: winnerScore });
  if (error) redirect(`${base}?error=${teamErrorKey(error)}`);
  revalidatePath(base);
  revalidatePath(`/organizer/${parsed.data.tournamentId}`, "layout");
  redirect(`${base}?forfeited=${typeof data === "number" ? data : 0}`);
}
