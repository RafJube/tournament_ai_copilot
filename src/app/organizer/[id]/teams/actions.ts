"use server";

import { revalidatePath } from "next/cache";
import { resolveReferencesQuietly } from "@/lib/organizer/rounds";
import { z } from "zod";
import { redirect } from "next/navigation";
import { requireTournamentRole } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { forfeitWinnerScore, resolveRules } from "@/domain";
import { isFormatLocked } from "@/lib/tournaments/schemas";
import { loadPlanning } from "@/lib/organizer/load";
import { planRegeneration } from "@/lib/organizer/regenerate";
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

  // the planning is recalculated around what remains: the forfeited matches free their slots (a failure here does not
  // undo the forfeit: the organizer can regenerate the remaining matches from the Planning screen)
  let replanned = 0;
  let gain = 0;
  let replanFailed: string | null = null;
  const plan = planRegeneration(await loadPlanning(parsed.data.tournamentId));
  if (!plan.ok) {
    replanFailed = plan.failure;
  } else if (plan.items.length > 0) {
    const applied = await supabase.rpc("apply_schedule", { p_tournament_id: parsed.data.tournamentId, p_items: plan.items });
    if (applied.error) replanFailed = applied.error.code === "PGRST202" || applied.error.code === "42883" ? "migration" : "write";
    else {
      replanned = plan.items.length;
      if (plan.endBefore && plan.endAfter) gain = Math.max(0, Math.round((plan.endBefore.getTime() - plan.endAfter.getTime()) / 60_000));
    }
  }
  await resolveReferencesQuietly(parsed.data.tournamentId); // forfeited matches count as played
  revalidatePath(base);
  revalidatePath(`/organizer/${parsed.data.tournamentId}`, "layout");
  redirect(`${base}?forfeited=${typeof data === "number" ? data : 0}&replanned=${replanned}&gain=${gain}${replanFailed ? `&replanFailed=${replanFailed}` : ""}`);
}

// Cancel the forfeit of a team: it plays again, the matches it lost by forfeit are "to play" again and the matches still to
// play are laid out again from now (the same calculation as "Regenerate the remaining matches"). One transaction.
export async function cancelForfeit(formData: FormData) {
  const tournamentId = typeof formData.get("tournamentId") === "string" ? String(formData.get("tournamentId")) : "";
  const parsed = z.object({ teamId: z.guid(), tournamentId: z.guid() }).safeParse({ teamId: formData.get("teamId"), tournamentId });
  if (!parsed.success) redirect(tournamentId ? `/organizer/${tournamentId}/teams?error=generic` : "/dashboard");
  await requireTournamentRole(parsed.data.tournamentId, "organizer");

  const base = `/organizer/${parsed.data.tournamentId}/teams`;
  const supabase = await createClient();
  const planning = await loadPlanning(parsed.data.tournamentId);
  const restore = new Set(planning.matches.filter((m) => m.forfeit_team_id === parsed.data.teamId).map((m) => m.id));
  const plan = planRegeneration(planning, { restoreMatchIds: restore });
  if (!plan.ok) redirect(`${base}?error=${plan.failure === "noField" ? "noField" : plan.failure === "noRoom" ? "noRoom" : plan.failure === "conflict" ? "conflict" : "generic"}`);

  const { data, error } = await supabase.rpc("cancel_forfeit", { p_team_id: parsed.data.teamId, p_items: plan.items });
  if (error) redirect(`${base}?error=${teamErrorKey(error)}`);
  await resolveReferencesQuietly(parsed.data.tournamentId);
  revalidatePath(base);
  revalidatePath(`/organizer/${parsed.data.tournamentId}`, "layout");
  redirect(`${base}?forfeitCancelled=${typeof data === "number" ? data : 0}`);
}

// A registered team takes the place of an empty team: its pool, its position and its matches (replace_placeholder, one transaction).
const replaceSchema = z.object({ tournamentId: z.guid(), teamId: z.guid(), placeholderId: z.guid() });
export async function replaceEmptyTeam(formData: FormData) {
  const parsed = replaceSchema.safeParse({ tournamentId: formData.get("tournamentId"), teamId: formData.get("teamId"), placeholderId: formData.get("placeholderId") });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId, teamId, placeholderId } = parsed.data;
  await requireTournamentRole(tournamentId, "organizer");
  const base = `/organizer/${tournamentId}/teams`;
  const supabase = await createClient();
  const { error } = await supabase.rpc("replace_placeholder", { p_tournament_id: tournamentId, p_placeholder_id: placeholderId, p_team_id: teamId });
  if (error) {
    const missing = error.code === "PGRST202" || error.code === "42883";
    redirect(`${base}?error=${missing ? "needMigration" : error.message.includes("matches_started") ? "started" : error.message.includes("tournament_full") ? "full" : "generic"}`);
  }
  revalidatePath(`/organizer/${tournamentId}`, "layout");
  redirect(base);
}
