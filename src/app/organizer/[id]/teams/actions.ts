"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTournamentRole } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { reviewSchema, teamErrorKey } from "@/lib/teams/schemas";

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
  const { error } = await supabase
    .from("teams")
    .update({ status })
    .eq("id", teamId)
    .eq("tournament_id", tournamentId);

  const base = `/organizer/${tournamentId}/teams`;
  if (error) redirect(`${base}?error=${teamErrorKey(error)}`);
  revalidatePath(base);
  redirect(base);
}
