"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { detectConflicts, findConflictsForCandidate, generateSchedule, resolveRules } from "@/domain";
import { requireTournamentRole } from "@/lib/auth/guards";
import { loadPlanning, toDomainMatch } from "@/lib/organizer/load";
import { parseVenueDateTime } from "@/lib/time";

const base = (id: string) => `/organizer/${id}/schedule`;
const done = (id: string, saved = false): never => {
  revalidatePath(base(id));
  redirect(saved ? `${base(id)}?saved=1` : base(id));
};
const fail = (id: string, key: string): never => redirect(`${base(id)}?error=${key}`);

const idSchema = z.object({ tournamentId: z.guid() });
const updateSchema = z.object({
  tournamentId: z.guid(),
  matchId: z.guid(),
  fieldId: z.union([z.guid(), z.literal("")]),
  start: z.string(),
});
const cancelSchema = z.object({ tournamentId: z.guid(), matchId: z.guid(), cancel: z.enum(["true", "false"]) });

// 23P01 = exclusion_violation (a field cannot host two overlapping matches)
const isConflict = (error: { code?: string }) => error.code === "23P01";

export async function generateScheduleAction(formData: FormData) {
  const parsed = idSchema.safeParse({ tournamentId: formData.get("tournamentId") });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId } = parsed.data;
  await requireTournamentRole(tournamentId, "organizer");

  const { supabase, tournament, pools, teams, fields, matches } = await loadPlanning(tournamentId);
  if (!tournament) redirect("/dashboard");
  if (matches.some((m) => m.status === "in_progress" || m.status === "done")) fail(tournamentId, "locked");

  let rules;
  try {
    rules = resolveRules(tournament.disciplineRules, tournament.rules);
  } catch {
    return fail(tournamentId, "rulesInvalid");
  }

  const fieldIds = fields.filter((f) => f.is_available).map((f) => f.id);
  if (fieldIds.length === 0) fail(tournamentId, "noFields");
  if (pools.length === 0) fail(tournamentId, "noPools");

  const accepted = teams.filter((team) => team.status === "accepted");
  const planPools = pools
    .map((p) => ({ poolId: p.id, teamIds: accepted.filter((team) => team.pool_id === p.id).map((team) => team.id) }))
    .filter((p) => p.teamIds.length >= 2);
  if (planPools.length === 0) fail(tournamentId, "nothingToPlan");

  const planned = generateSchedule({ pools: planPools, fieldIds, startsAt: new Date(tournament.startsAt), rules });

  // deterministic re-check of the result before anything is written
  const asMatches = planned.map((p, i) => ({ ...p, id: `new-${i}`, status: "scheduled" as const }));
  if (detectConflicts(asMatches).length > 0) fail(tournamentId, "conflict");

  const removed = await supabase.from("matches").delete().eq("tournament_id", tournamentId);
  if (removed.error) fail(tournamentId, "generic");
  const inserted = await supabase.from("matches").insert(
    planned.map((p) => ({
      tournament_id: tournamentId, pool_id: p.poolId, field_id: p.fieldId, team_a: p.teamA, team_b: p.teamB,
      starts_at: p.startsAt.toISOString(), ends_at: p.endsAt.toISOString(),
    })),
  );
  if (inserted.error) fail(tournamentId, "generic");
  done(tournamentId, true);
}

export async function clearScheduleAction(formData: FormData) {
  const parsed = idSchema.safeParse({ tournamentId: formData.get("tournamentId") });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId } = parsed.data;
  await requireTournamentRole(tournamentId, "organizer");

  const { supabase, matches } = await loadPlanning(tournamentId);
  if (matches.some((m) => m.status === "in_progress" || m.status === "done")) fail(tournamentId, "locked");
  const { error } = await supabase.from("matches").delete().eq("tournament_id", tournamentId);
  if (error) fail(tournamentId, "generic");
  done(tournamentId);
}

// Moves a match (field and/or start time, same duration). Checked by the engine, then by the database.
export async function updateMatchAction(formData: FormData) {
  const parsed = updateSchema.safeParse({
    tournamentId: formData.get("tournamentId"), matchId: formData.get("matchId"),
    fieldId: formData.get("fieldId"), start: formData.get("start"),
  });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId, matchId, fieldId, start } = parsed.data;
  await requireTournamentRole(tournamentId, "organizer");

  const startsAt = parseVenueDateTime(start);
  if (!startsAt) fail(tournamentId, "invalid");

  const { supabase, matches, fields } = await loadPlanning(tournamentId);
  const current = matches.find((m) => m.id === matchId);
  if (!current) fail(tournamentId, "invalid");

  const duration = new Date(current!.ends_at).getTime() - new Date(current!.starts_at).getTime();
  const candidate = {
    ...toDomainMatch(current!),
    fieldId: fieldId === "" ? null : fieldId,
    startsAt: startsAt!,
    endsAt: new Date(startsAt!.getTime() + duration),
  };
  const unavailable = fields.filter((f) => !f.is_available).map((f) => f.id);
  if (findConflictsForCandidate(matches.map(toDomainMatch), candidate, { unavailableFieldIds: unavailable }).length > 0) {
    fail(tournamentId, "conflict");
  }

  const { error } = await supabase
    .from("matches")
    .update({ field_id: candidate.fieldId, starts_at: candidate.startsAt.toISOString(), ends_at: candidate.endsAt.toISOString() })
    .eq("id", matchId).eq("tournament_id", tournamentId);
  if (error) fail(tournamentId, isConflict(error) ? "conflict" : "generic");
  done(tournamentId, true);
}

export async function setMatchCancelledAction(formData: FormData) {
  const parsed = cancelSchema.safeParse({ tournamentId: formData.get("tournamentId"), matchId: formData.get("matchId"), cancel: formData.get("cancel") });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId, matchId, cancel } = parsed.data;
  await requireTournamentRole(tournamentId, "organizer");

  const { supabase, matches, fields } = await loadPlanning(tournamentId);
  const current = matches.find((m) => m.id === matchId);
  if (!current) fail(tournamentId, "invalid");

  if (cancel === "false") {
    // reinstating can re-create a conflict: check with the engine first (the database checks again)
    const unavailable = fields.filter((f) => !f.is_available).map((f) => f.id);
    const candidate = { ...toDomainMatch(current!), status: "scheduled" as const };
    if (findConflictsForCandidate(matches.map(toDomainMatch), candidate, { unavailableFieldIds: unavailable }).length > 0) fail(tournamentId, "conflict");
  }
  const { error } = await supabase.from("matches").update({ status: cancel === "true" ? "cancelled" : "scheduled" }).eq("id", matchId).eq("tournament_id", tournamentId);
  if (error) fail(tournamentId, isConflict(error) ? "conflict" : "generic");
  done(tournamentId);
}
