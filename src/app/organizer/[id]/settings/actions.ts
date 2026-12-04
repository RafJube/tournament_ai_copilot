"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireTournamentRole } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { parseRoundsForm } from "@/lib/tournaments/roundsForm";
import { canEditTournament, isFormatLocked, settingsSchema, updateErrorKey, updateTournamentSchema } from "@/lib/tournaments/schemas";

export async function updateTournamentSettings(formData: FormData) {
  const parsed = settingsSchema.safeParse({
    tournamentId: formData.get("tournamentId") ?? undefined,
    status: formData.get("status") ?? undefined,
    isPublic: formData.get("isPublic") ?? undefined,
  });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId, status, isPublic } = parsed.data;
  const base = `/organizer/${tournamentId}/settings`;
  await requireTournamentRole(tournamentId, "organizer");

  // RLS (tournaments_update) and the column grants re-check: only status/visibility change here
  const supabase = await createClient();
  const { data, error } = await supabase.from("tournaments").update({ status, is_public: isPublic }).eq("id", tournamentId).select("id");
  if (error || !data || data.length !== 1) redirect(`${base}?error=1`);

  revalidatePath(base);
  revalidatePath("/");
  redirect(`${base}?saved=1`);
}

const field = (formData: FormData, key: string) => formData.get(key) ?? undefined;
const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

// Edits the parameters of a tournament (a draft for an organizer, any status for the platform admin).
export async function updateTournamentDetails(formData: FormData) {
  const idCheck = z.guid().safeParse(formData.get("tournamentId"));
  if (!idCheck.success) redirect("/dashboard");
  const tournamentId = idCheck.data;
  const base = `/organizer/${tournamentId}/settings`;
  await requireTournamentRole(tournamentId, "organizer");

  // once the tournament has started (running or finished) only the name and the display of the overall ranking can still
  // change (status and visibility have their own form); re-checked here, not just on the screen
  const supabaseFirst = await createClient();
  const { data: now } = await supabaseFirst.from("tournaments").select("status").eq("id", tournamentId).maybeSingle();
  if (!now) redirect("/dashboard");
  if (isFormatLocked(now.status)) {
    const name = z.string().trim().min(1).max(120).safeParse(formData.get("name"));
    if (!name.success) redirect(`${base}?editError=invalid`);
    const showOverall = formData.get("showOverallRanking") === "on";
    let renamed = await supabaseFirst.from("tournaments").update({ name: name.data, show_overall_ranking: showOverall }).eq("id", tournamentId).select("id");
    // transitional: before migration 0015 the column does not exist; fine unless the ranking was asked for
    if ((renamed.error?.code === "42703" || renamed.error?.code === "PGRST204") && !showOverall) {
      renamed = await supabaseFirst.from("tournaments").update({ name: name.data }).eq("id", tournamentId).select("id");
    }
    if (renamed.error?.code === "42703" || renamed.error?.code === "PGRST204") redirect(`${base}?editError=needMigration`);
    if (renamed.error || !renamed.data || renamed.data.length !== 1) redirect(`${base}?editError=generic`);
    revalidatePath(`/organizer/${tournamentId}`, "layout");
    revalidatePath("/");
    redirect(`${base}?saved=1`);
  }

  const parsed = updateTournamentSchema.safeParse({
    tournamentId,
    disciplineId: field(formData, "disciplineId"),
    name: field(formData, "name"),
    startsAt: field(formData, "startsAt"),
    endsAt: field(formData, "endsAt"),
    showOverallRanking: field(formData, "showOverallRanking"),
    venue: field(formData, "venue"),
    capacity: field(formData, "capacity"),
    breakMinutes: field(formData, "breakMinutes"),
    formatDescription: field(formData, "formatDescription"),
  });
  if (!parsed.success) redirect(`${base}?editError=${parsed.error.issues.some((i) => i.path[0] === "endsAt") ? "endsBeforeStart" : "invalid"}`);
  const input = parsed.data;

  const supabase = await createClient();
  const { data: current } = await supabase.from("tournaments").select("status, rules").eq("id", tournamentId).maybeSingle();
  if (!current) redirect("/dashboard");
  // organizers edit drafts only; the platform admin edits any tournament (re-checked here, not just on the screen)
  const { data: isAdmin } = await supabase.rpc("is_platform_admin");
  if (!canEditTournament(current.status, isAdmin === true)) redirect(`${base}?editError=notDraft`);

  // inside the rules only the break and the final phase change: pool count and the rest are kept
  const currentRules = isPlainObject(current.rules) ? current.rules : {};
  const poolCount = typeof currentRules.pool_count === "number" ? currentRules.pool_count : 1;
  // the rounds (number, type of each, qualifiers...): validated here (a bracket is the last round, round 1 is pools)
  const roundsForm = parseRoundsForm(formData, poolCount);
  if (roundsForm.ok === false) redirect(`${base}?editError=roundsInvalid`);
  const rules = {
    ...currentRules,
    break_minutes: input.breakMinutes,
    ...(roundsForm.ok === true ? { rounds: roundsForm.rounds } : {}),
  };
  const changes = {
    name: input.name,
    discipline_id: input.disciplineId,
    starts_at: input.startsAt.toISOString(),
    venue: input.venue ?? null,
    capacity: input.capacity,
    rules,
    format_description: input.formatDescription ?? null,
  };
  let result = await supabase
    .from("tournaments")
    .update({ ...changes, ends_at: input.endsAt ? input.endsAt.toISOString() : null, show_overall_ranking: input.showOverallRanking })
    .eq("id", tournamentId)
    .select("id");
  // transitional: before migrations 0013 / 0015 the columns do not exist (42703, or PGRST204 through the API);
  // fine as long as nothing was asked for that needs them
  if ((result.error?.code === "42703" || result.error?.code === "PGRST204") && !input.endsAt && !input.showOverallRanking) {
    result = await supabase.from("tournaments").update(changes).eq("id", tournamentId).select("id");
  }
  const { data, error } = result;
  if (error) redirect(`${base}?editError=${updateErrorKey(error)}`);
  if (!data || data.length !== 1) redirect(`${base}?editError=generic`);

  revalidatePath(base);
  redirect(`${base}?saved=1`);
}

// Deletes the tournament and everything in it (teams, pools, matches, fields...: cascade). Platform admin, or an organizer while it is a draft (RLS tournaments_delete);
// the name must be typed again, re-checked here.
const deleteSchema = z.object({ tournamentId: z.guid(), confirmName: z.string().max(200) });
export async function deleteTournament(formData: FormData) {
  const parsed = deleteSchema.safeParse({ tournamentId: formData.get("tournamentId") ?? undefined, confirmName: formData.get("confirmName") ?? "" });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId, confirmName } = parsed.data;
  const base = `/organizer/${tournamentId}/settings`;
  await requireTournamentRole(tournamentId, "organizer");

  const supabase = await createClient();
  const { data: isAdmin } = await supabase.rpc("is_platform_admin");
  const { data: current } = await supabase.from("tournaments").select("name, slug, status").eq("id", tournamentId).maybeSingle();
  if (!current) redirect("/dashboard");
  // a platform admin deletes any tournament, an organizer only a draft (RLS tournaments_delete checks it too)
  if (isAdmin !== true && current.status !== "draft") redirect(`${base}?error=deleteForbidden`);
  if (confirmName.trim() !== current.name.trim()) redirect(`${base}?error=deleteName`);

  const { data, error } = await supabase.from("tournaments").delete().eq("id", tournamentId).select("id");
  if (error || !data || data.length !== 1) redirect(`${base}?error=deleteFailed`);

  revalidatePath("/", "layout");
  redirect("/dashboard?deleted=1");
}
