"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { detectConflicts, findConflictsForCandidate, inferScheduleTiming, isStartedMatch, relocateOffFields, rescheduleInOrder, resolveRules } from "@/domain";
import { requireTournamentRole } from "@/lib/auth/guards";
import { loadPlanning, toDomainMatch } from "@/lib/organizer/load";
import { rebuildSchedule } from "@/lib/organizer/planning";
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

  const failure = await rebuildSchedule(tournamentId);
  if (failure) fail(tournamentId, failure);
  done(tournamentId, true);
}

export async function clearScheduleAction(formData: FormData) {
  const parsed = idSchema.safeParse({ tournamentId: formData.get("tournamentId") });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId } = parsed.data;
  await requireTournamentRole(tournamentId, "organizer");

  const { supabase, matches } = await loadPlanning(tournamentId);
  if (matches.some((m) => isStartedMatch(m.status))) fail(tournamentId, "locked");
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
  // a match in progress or finished never changes (the database refuses it too)
  if (isStartedMatch(current!.status)) fail(tournamentId, "matchStarted");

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
  // only a scheduled match can be cancelled, only a cancelled one reinstated: a started or finished match is frozen
  if (cancel === "true" ? current!.status !== "scheduled" : current!.status !== "cancelled") fail(tournamentId, "matchStarted");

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

// ---- drag and drop in the detailed list: reorder, the times are recalculated ---------------------------------------
// Called from the browser as a function (no redirect): it answers with a result so that the list keeps its state.
// The order is turned into a conflict-free schedule by the engine (src/domain/reschedule.ts), re-checked here, then
// written in ONE transaction by the database (apply_schedule), which checks the fields and the teams once more.

// `detail` names the technical reason of a refusal (a code, never data): it lets a failure be understood and reported.
export type ReorderResult =
  | { ok: true; updated: number } // updated = how many matches changed time or field
  | { ok: false; error: "notMovable" | "invalid" | "stale" | "conflict" | "noRoom" | "noField" | "missingMigration" | "generic"; detail?: string };

const reorderSchema = z.object({ tournamentId: z.guid(), order: z.array(z.guid()).min(1).max(2000) });

export async function reorderSchedule(input: unknown): Promise<ReorderResult> {
  const parsed = reorderSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", detail: `input:${parsed.error.issues[0]?.path.join(".") || "root"}` };
  const { tournamentId, order } = parsed.data;
  await requireTournamentRole(tournamentId, "organizer");

  const { supabase, tournament, fields, matches } = await loadPlanning(tournamentId);
  if (!tournament) return { ok: false, error: "invalid", detail: "tournament" };

  let rules;
  try {
    rules = resolveRules(tournament.disciplineRules, tournament.rules);
  } catch {
    return { ok: false, error: "invalid", detail: "rules" };
  }
  const current = matches.map(toDomainMatch);
  // keep the rhythm of the existing schedule; fall back on the rules when it cannot be read (one start time only)
  const stride = inferScheduleTiming(current)?.slotMinutes ?? rules.match_duration_minutes + rules.break_minutes;
  const fieldIds = fields.filter((f) => f.is_available).map((f) => f.id);

  const result = rescheduleInOrder(current, order, { fieldIds, strideMinutes: stride });
  if (!result.ok) {
    if (result.reason === "not_movable") return { ok: false, error: "notMovable" };
    if (result.reason === "no_field") return { ok: false, error: "noField" };
    if (result.reason === "no_room") return { ok: false, error: "noRoom" };
    // an id that is not in the schedule any more: the list on screen is out of date (regenerated meanwhile)
    if (result.reason === "unknown_match") return { ok: false, error: "stale", detail: result.reason };
    return { ok: false, error: "invalid", detail: result.reason };
  }

  // deterministic re-check of the result before anything is written
  const unavailable = fields.filter((f) => !f.is_available).map((f) => f.id);
  const moved = new Set(order);
  const problems = detectConflicts(result.matches, { unavailableFieldIds: unavailable }).filter((c) =>
    "matchIds" in c ? c.matchIds.some((id) => moved.has(id)) : moved.has(c.matchId),
  );
  if (problems.length > 0) return { ok: false, error: "conflict" };

  // only what actually changes is written
  const before = new Map(current.map((m) => [m.id, m]));
  const items = result.matches
    .filter((m) => {
      const old = before.get(m.id);
      return moved.has(m.id) && old && (old.fieldId !== m.fieldId || old.startsAt.getTime() !== m.startsAt.getTime() || old.endsAt.getTime() !== m.endsAt.getTime());
    })
    .map((m) => ({ match_id: m.id, field_id: m.fieldId, starts_at: m.startsAt.toISOString(), ends_at: m.endsAt.toISOString() }));
  if (items.length === 0) return { ok: true, updated: 0 };

  const { error } = await supabase.rpc("apply_schedule", { p_tournament_id: tournamentId, p_items: items });
  if (error) {
    if (error.code === "23P01" || error.message.includes("team_overlap")) return { ok: false, error: "conflict" };
    if (error.message.includes("invalid_schedule")) return { ok: false, error: "notMovable" };
    // PGRST202 / 42883: the database function does not exist yet (migration 0010 not applied)
    if (error.code === "PGRST202" || error.code === "42883" || /apply_schedule/.test(error.message)) return { ok: false, error: "missingMigration" };
    return { ok: false, error: "generic" };
  }
  revalidatePath(`/organizer/${tournamentId}`, "layout");
  return { ok: true, updated: items.length };
}

// A field is unavailable: the matches still to play that sit on it move to available fields (same time when a field is
// free, otherwise the next free slot). Matches in progress or finished are never touched. Checked by the engine, then
// written in ONE transaction by apply_schedule (which re-checks fields and teams and refuses non-scheduled matches).
export async function relocateFieldMatchesAction(formData: FormData) {
  const parsed = idSchema.safeParse({ tournamentId: formData.get("tournamentId") });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId } = parsed.data;
  await requireTournamentRole(tournamentId, "organizer");

  const { supabase, tournament, fields, matches } = await loadPlanning(tournamentId);
  if (!tournament) return fail(tournamentId, "invalid");
  let rules;
  try {
    rules = resolveRules(tournament.disciplineRules, tournament.rules);
  } catch {
    return fail(tournamentId, "rulesInvalid");
  }
  const current = matches.map(toDomainMatch);
  const stride = inferScheduleTiming(current)?.slotMinutes ?? rules.match_duration_minutes + rules.break_minutes;
  const fieldIds = fields.filter((f) => f.is_available).map((f) => f.id);

  const result = relocateOffFields(current, { fieldIds, strideMinutes: stride });
  if (!result.ok) return fail(tournamentId, result.reason === "no_field" ? "relocateNoField" : result.reason === "no_room" ? "relocateNoRoom" : "generic");
  if (result.movedIds.length === 0) done(tournamentId);

  const unavailable = fields.filter((f) => !f.is_available).map((f) => f.id);
  const moved = new Set(result.movedIds);
  const problems = detectConflicts(result.matches, { unavailableFieldIds: unavailable }).filter((c) =>
    "matchIds" in c ? c.matchIds.some((id) => moved.has(id)) : moved.has(c.matchId),
  );
  if (problems.length > 0) return fail(tournamentId, "conflict");

  const items = result.matches
    .filter((m) => moved.has(m.id))
    .map((m) => ({ match_id: m.id, field_id: m.fieldId, starts_at: m.startsAt.toISOString(), ends_at: m.endsAt.toISOString() }));
  const { error } = await supabase.rpc("apply_schedule", { p_tournament_id: tournamentId, p_items: items });
  if (error) return fail(tournamentId, error.code === "23P01" || error.message.includes("team_overlap") ? "conflict" : "generic");

  revalidatePath(`/organizer/${tournamentId}`, "layout");
  redirect(`${base(tournamentId)}?relocated=${items.length}`);
}
