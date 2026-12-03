"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/guards";
import { getI18n } from "@/lib/i18n/server";
import { createClient } from "@/lib/supabase/server";
import {
  buildInitialRules,
  createTournamentSchema,
  makeSlug,
  randomSuffix,
  tournamentErrorKey,
} from "@/lib/tournaments/schemas";

export type CreateTournamentState = { error?: string };

const field = (formData: FormData, key: string) => formData.get(key) ?? undefined;

export async function createTournament(_prev: CreateTournamentState, formData: FormData): Promise<CreateTournamentState> {
  const { t } = await getI18n();
  // identity comes from the server session, never from the form
  const user = await requireUser("/organizer/new");

  const parsed = createTournamentSchema.safeParse({
    disciplineId: field(formData, "disciplineId"),
    name: field(formData, "name"),
    startsAt: field(formData, "startsAt"),
    endsAt: field(formData, "endsAt"),
    showOverallRanking: field(formData, "showOverallRanking"),
    venue: field(formData, "venue"),
    fieldCount: field(formData, "fieldCount"),
    capacity: field(formData, "capacity"),
    breakMinutes: field(formData, "breakMinutes"),
    formatDescription: field(formData, "formatDescription"),
  });
  if (!parsed.success) return { error: parsed.error.issues.some((i) => i.path[0] === "endsAt") ? t.organizer.create.errors.endsBeforeStart : t.organizer.create.errors.invalid };
  const input = parsed.data;

  const supabase = await createClient();
  // The id is generated here and the insert asks for no RETURNING: the creator only becomes visible to RLS
  // (organizer membership) once the AFTER INSERT trigger has run.
  const id = crypto.randomUUID();
  let failure: { code?: string; message?: string } | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const { error } = await supabase.from("tournaments").insert({
      id,
      slug: makeSlug(input.name, randomSuffix()),
      name: input.name,
      discipline_id: input.disciplineId,
      starts_at: input.startsAt.toISOString(),
      ...(input.endsAt ? { ends_at: input.endsAt.toISOString() } : {}),
      ...(input.showOverallRanking ? { show_overall_ranking: true } : {}),
      venue: input.venue ?? null,
      capacity: input.capacity,
      rules: buildInitialRules(input.breakMinutes),
      format_description: input.formatDescription ?? null,
      created_by: user.id, // RLS + tournaments_guard re-check: must be the caller; status 'draft', private
    });
    failure = error;
    if (!error || error.code !== "23505") break; // only a slug collision is worth retrying
  }
  if (failure) return { error: t.organizer.create.errors[tournamentErrorKey(failure)] };

  const { error: fieldsError } = await supabase.from("fields").insert(
    Array.from({ length: input.fieldCount }, (_, i) => ({ tournament_id: id, name: `${t.tournament.field} ${i + 1}` })),
  );
  // the tournament exists: if the fields failed, the organizer can add them on the Fields screen
  if (fieldsError) redirect(`/organizer/${id}/fields?error=generic`);

  redirect(`/organizer/${id}/settings?created=1`);
}
