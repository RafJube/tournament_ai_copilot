"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireTournamentRole } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { canEditTournament, settingsSchema, updateErrorKey, updateTournamentSchema } from "@/lib/tournaments/schemas";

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
  const { data, error } = await supabase
    .from("tournaments")
    .update({ status, is_public: isPublic })
    .eq("id", tournamentId)
    .select("id");
  if (error || !data || data.length !== 1) redirect(`${base}?error=1`);

  revalidatePath(base);
  revalidatePath("/");
  redirect(`${base}?saved=1`);
}

const field = (formData: FormData, key: string) => formData.get(key) ?? undefined;
const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// Edits every parameter of a tournament, only while it is a draft (the screen is read-only afterwards).
export async function updateTournamentDetails(formData: FormData) {
  const idCheck = z.guid().safeParse(formData.get("tournamentId"));
  if (!idCheck.success) redirect("/dashboard");
  const tournamentId = idCheck.data;
  const base = `/organizer/${tournamentId}/settings`;
  await requireTournamentRole(tournamentId, "organizer");

  const parsed = updateTournamentSchema.safeParse({
    tournamentId,
    disciplineId: field(formData, "disciplineId"),
    name: field(formData, "name"),
    startsAt: field(formData, "startsAt"),
    venue: field(formData, "venue"),
    capacity: field(formData, "capacity"),
    breakMinutes: field(formData, "breakMinutes"),
    formatDescription: field(formData, "formatDescription"),
  });
  if (!parsed.success) redirect(`${base}?editError=invalid`);
  const input = parsed.data;

  const supabase = await createClient();
  const { data: current } = await supabase.from("tournaments").select("status, rules").eq("id", tournamentId).maybeSingle();
  if (!current) redirect("/dashboard");
  // organizers edit drafts only; the platform admin edits any tournament (re-checked here, not just on the screen)
  const { data: isAdmin } = await supabase.rpc("is_platform_admin");
  if (!canEditTournament(current.status, isAdmin === true)) redirect(`${base}?editError=notDraft`);

  // only the break changes inside the rules: pool count and the rest are kept
  const rules = { ...(isPlainObject(current.rules) ? current.rules : {}), break_minutes: input.breakMinutes };
  const { data, error } = await supabase
    .from("tournaments")
    .update({
      name: input.name,
      discipline_id: input.disciplineId,
      starts_at: input.startsAt.toISOString(),
      venue: input.venue ?? null,
      capacity: input.capacity,
      rules,
      format_description: input.formatDescription ?? null,
    })
    .eq("id", tournamentId)
    .select("id");
  if (error) redirect(`${base}?editError=${updateErrorKey(error)}`);
  if (!data || data.length !== 1) redirect(`${base}?editError=generic`);

  revalidatePath(base);
  redirect(`${base}?saved=1`);
}
