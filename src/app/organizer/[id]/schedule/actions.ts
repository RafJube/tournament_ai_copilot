"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { absorbDelay, restoreDelay, detectConflicts, findConflictsForCandidate, inferScheduleTiming, isStartedMatch, relocateOffFields, rescheduleInOrder, resolveRules } from "@/domain";
import { requireTournamentRole } from "@/lib/auth/guards";
import { loadPlanning, toDomainMatch } from "@/lib/organizer/load";
import { planRegeneration } from "@/lib/organizer/regenerate";
import { rebuildSchedule } from "@/lib/organizer/planning";
import { getI18n } from "@/lib/i18n/server";
import { resolveReferencesQuietly } from "@/lib/organizer/rounds";

const base = (id: string) => `/organizer/${id}/schedule`;
// `anchor` = a match id: the page comes back on that match (not at the top of the page)
const at = (anchor?: string) => (anchor ? `#match-${anchor}` : "");
const done = (id: string, saved = false, anchor?: string): never => {
  revalidatePath(base(id));
  redirect(`${saved ? `${base(id)}?saved=1` : base(id)}${at(anchor)}`);
};
const fail = (id: string, key: string, anchor?: string): never => redirect(`${base(id)}?error=${key}${at(anchor)}`);

const idSchema = z.object({ tournamentId: z.guid() });

// the break between two matches of the tournament's rules (0 when the rules cannot be read)
const breakOf = (tournament: { rules: unknown; disciplineRules: unknown } | null): number => {
  if (!tournament) return 0;
  try {
    return resolveRules(tournament.disciplineRules, tournament.rules).break_minutes;
  } catch {
    return 0;
  }
};
const cancelSchema = z.object({ tournamentId: z.guid(), matchId: z.guid(), cancel: z.enum(["true", "false"]) });

// 23P01 = exclusion_violation (a field cannot host two overlapping matches)
const isConflict = (error: { code?: string }) => error.code === "23P01";

export async function generateScheduleAction(formData: FormData) {
  const parsed = idSchema.safeParse({ tournamentId: formData.get("tournamentId") });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId } = parsed.data;
  await requireTournamentRole(tournamentId, "organizer");

  const { t } = await getI18n();
  const failure = await rebuildSchedule(tournamentId, t.planning.poolPrefix);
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
  // the pools of the later rounds only exist with their matches (migration 0024: pools.tour; before it nothing to delete)
  const laterPools = await supabase.from("pools").delete().eq("tournament_id", tournamentId).gt("tour", 1);
  if (laterPools.error && laterPools.error.code !== "42703") fail(tournamentId, "generic");
  done(tournamentId);
}

export async function setMatchCancelledAction(formData: FormData) {
  const parsed = cancelSchema.safeParse({ tournamentId: formData.get("tournamentId"), matchId: formData.get("matchId"), cancel: formData.get("cancel") });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId, matchId, cancel } = parsed.data;
  await requireTournamentRole(tournamentId, "organizer");

  const { supabase, matches, fields } = await loadPlanning(tournamentId);
  const current = matches.find((m) => m.id === matchId);
  if (!current) fail(tournamentId, "invalid", matchId);
  // only a scheduled match can be cancelled, only a cancelled one reinstated: a started or finished match is frozen
  if (cancel === "true" ? current!.status !== "scheduled" : current!.status !== "cancelled") fail(tournamentId, "matchStarted", matchId);

  if (cancel === "false") {
    // reinstating can re-create a conflict: check with the engine first (the database checks again)
    const unavailable = fields.filter((f) => !f.is_available).map((f) => f.id);
    const candidate = { ...toDomainMatch(current!), status: "scheduled" as const };
    if (findConflictsForCandidate(matches.map(toDomainMatch), candidate, { unavailableFieldIds: unavailable }).length > 0) fail(tournamentId, "conflict", matchId);
  }
  const { error } = await supabase.from("matches").update({ status: cancel === "true" ? "cancelled" : "scheduled" }).eq("id", matchId).eq("tournament_id", tournamentId);
  if (error) fail(tournamentId, isConflict(error) ? "conflict" : "generic", matchId);
  await resolveReferencesQuietly(tournamentId); // a cancelled match counts as finished for the pools
  done(tournamentId, false, matchId);
}

// ---- drag and drop in the detailed list: reorder, the times are recalculated ---------------------------------------
// Called from the browser as a function (no redirect): it answers with a result so that the list keeps its state.
// The order is turned into a conflict-free schedule by the engine (src/domain/reschedule.ts), re-checked here, then
// written in ONE transaction by the database (apply_schedule), which checks the fields and the teams once more.

// `detail` names the technical reason of a refusal (a code, never data): it lets a failure be understood and reported.
export type ReorderResult =
  | { ok: true; updated: number } // updated = how many matches changed time or field
  | { ok: false; error: "notMovable" | "invalid" | "stale" | "conflict" | "noRoom" | "noField" | "dependency" | "missingMigration" | "generic"; detail?: string };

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

  // a match of a later round never goes before the end of the rounds that come first (and the break after them)
  const roundOf = new Map(matches.map((m) => [m.id, m.tour ?? 1]));
  const firstRound = Math.min(...order.map((id) => roundOf.get(id) ?? 1));
  const earlierEnd = Math.max(0, ...matches.filter((m) => (m.tour ?? 1) < firstRound && m.status !== "cancelled").map((m) => new Date(m.ends_at).getTime()));
  const notBefore = earlierEnd > 0 ? new Date(earlierEnd + rules.break_minutes * 60_000) : undefined;

  const result = rescheduleInOrder(current, order, { fieldIds, strideMinutes: stride, notBefore, breakMinutes: rules.break_minutes });
  if (!result.ok) {
    if (result.reason === "not_movable") return { ok: false, error: "notMovable" };
    if (result.reason === "no_field") return { ok: false, error: "noField" };
    if (result.reason === "no_room") return { ok: false, error: "noRoom" };
    if (result.reason === "dependency") return { ok: false, error: "dependency" };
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

  const result = relocateOffFields(current, { fieldIds, strideMinutes: stride, breakMinutes: breakOf(tournament) });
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

// ---- a match is late / regenerate what remains -----------------------------------------------------------------
// No AI here: the engine computes, the database writes in ONE transaction (apply_schedule), the organizer decides.

const delaySchema = z.object({ tournamentId: z.guid(), matchId: z.guid(), minutes: z.coerce.number().int().min(1).max(1440) });

// "This match in progress runs late by N minutes": its end is pushed back, and the matches still to play that this
// bothers (same field, or one of its teams) are shifted just as much as needed, one after the other.
// Checked by the engine, then written in ONE transaction by delay_running_match.
export async function delayMatchAction(formData: FormData) {
  const parsed = delaySchema.safeParse({ tournamentId: formData.get("tournamentId"), matchId: formData.get("matchId"), minutes: formData.get("minutes") });
  if (!parsed.success) {
    const id = z.guid().safeParse(formData.get("tournamentId"));
    return id.success ? fail(id.data, "delayInvalid") : redirect("/dashboard");
  }
  const { tournamentId, matchId, minutes } = parsed.data;
  await requireTournamentRole(tournamentId, "organizer");

  const { supabase, tournament, fields, matches } = await loadPlanning(tournamentId);
  const current = matches.map(toDomainMatch);
  const fieldIds = fields.filter((f) => f.is_available).map((f) => f.id);
  const result = absorbDelay(current, matchId, minutes, fieldIds, breakOf(tournament));
  if (!result.ok) return fail(tournamentId, result.reason === "invalid_delay" ? "delayInvalid" : result.reason === "not_running" ? "notRunning" : result.reason === "no_field" ? "relocateNoField" : "invalid", matchId);

  const unavailable = fields.filter((f) => !f.is_available).map((f) => f.id);
  const touched = new Set([matchId, ...result.movedIds]);
  const problems = detectConflicts(result.matches, { unavailableFieldIds: unavailable }).filter((c) =>
    "matchIds" in c ? c.matchIds.some((id) => touched.has(id)) : touched.has(c.matchId),
  );
  if (problems.some((c) => c.type !== "field_unavailable")) return fail(tournamentId, "conflict", matchId);

  const items = result.matches
    .filter((m) => result.movedIds.includes(m.id))
    .map((m) => ({ match_id: m.id, field_id: m.fieldId, starts_at: m.startsAt.toISOString(), ends_at: m.endsAt.toISOString() }));
  const { error } = await supabase.rpc("delay_running_match", { p_match_id: matchId, p_minutes: minutes, p_items: items });
  if (error) {
    if (error.code === "23P01" || error.message.includes("team_overlap")) return fail(tournamentId, "conflict", matchId);
    if (error.message.includes("match_not_running")) return fail(tournamentId, "notRunning", matchId);
    // PGRST202 / 42883: the database function does not exist yet (migration 0016 not applied)
    if (error.code === "PGRST202" || error.code === "42883") return fail(tournamentId, "delayMigration", matchId);
    return fail(tournamentId, "generic", matchId);
  }
  revalidatePath(`/organizer/${tournamentId}`, "layout");
  redirect(`${base(tournamentId)}?delayed=${items.length}${at(matchId)}`);
}

// Regenerate the matches still to play: they are laid out again from NOW on the available fields, around the matches in
// progress or finished (which stay as they are). A delay is absorbed because nothing is placed before the current time.
export async function regenerateRemainingAction(formData: FormData) {
  const parsed = idSchema.safeParse({ tournamentId: formData.get("tournamentId") });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId } = parsed.data;
  await requireTournamentRole(tournamentId, "organizer");

  // the same calculation as after a forfeit (src/lib/organizer/regenerate.ts): from now, standard duration for every
  // match still to play, around the matches in progress or finished, forfeited matches taking no slot
  const planning = await loadPlanning(tournamentId);
  const plan = planRegeneration(planning);
  if (!plan.ok) return fail(tournamentId, plan.failure === "noField" ? "relocateNoField" : plan.failure === "noRoom" ? "relocateNoRoom" : plan.failure === "conflict" ? "conflict" : "rulesInvalid");
  if (plan.items.length > 0) {
    const { error } = await planning.supabase.rpc("apply_schedule", { p_tournament_id: tournamentId, p_items: plan.items });
    if (error) {
      if (error.code === "23P01" || error.message.includes("team_overlap")) return fail(tournamentId, "conflict");
      if (error.message.includes("invalid_schedule")) return fail(tournamentId, "matchStarted");
      return fail(tournamentId, error.code === "PGRST202" || error.code === "42883" ? "missingMigration" : "generic");
    }
  }
  revalidatePath(`/organizer/${tournamentId}`, "layout");
  redirect(`${base(tournamentId)}?regenerated=${plan.items.length}`);
}

// Cancel the delay of a match in progress: it gets its planned end back, and the matches that were pushed go back to
// their planned slots as far as other late matches allow (restoreDelay). One transaction (cancel_delay).
export async function cancelDelayAction(formData: FormData) {
  const parsed = z.object({ tournamentId: z.guid(), matchId: z.guid() }).safeParse({ tournamentId: formData.get("tournamentId"), matchId: formData.get("matchId") });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId, matchId } = parsed.data;
  await requireTournamentRole(tournamentId, "organizer");

  const { supabase, tournament, fields, matches } = await loadPlanning(tournamentId);
  const current = matches.map(toDomainMatch);
  const result = restoreDelay(current, matchId, fields.filter((f) => f.is_available).map((f) => f.id), breakOf(tournament));
  if (!result.ok) return fail(tournamentId, result.reason === "not_delayed" ? "notDelayed" : result.reason === "no_field" ? "relocateNoField" : "invalid", matchId);

  const touched = new Set([matchId, ...result.items.map((i) => i.id)]);
  const unavailable = fields.filter((f) => !f.is_available).map((f) => f.id);
  const problems = detectConflicts(result.matches, { unavailableFieldIds: unavailable }).filter((c) =>
    "matchIds" in c ? c.matchIds.some((id) => touched.has(id)) : touched.has(c.matchId),
  );
  if (problems.some((c) => c.type !== "field_unavailable")) return fail(tournamentId, "conflict", matchId);

  const items = result.items.map((item) => {
    const m = result.matches.find((x) => x.id === item.id)!;
    return { match_id: m.id, field_id: m.fieldId, starts_at: m.startsAt.toISOString(), ends_at: m.endsAt.toISOString(), keep_planned: item.stillDelayed };
  });
  const { error } = await supabase.rpc("cancel_delay", { p_match_id: matchId, p_items: items });
  if (error) {
    if (error.code === "23P01" || error.message.includes("team_overlap")) return fail(tournamentId, "conflict", matchId);
    if (error.message.includes("match_not_delayed")) return fail(tournamentId, "notDelayed", matchId);
    if (error.code === "PGRST202" || error.code === "42883") return fail(tournamentId, "delayMigration", matchId);
    return fail(tournamentId, "generic", matchId);
  }
  revalidatePath(`/organizer/${tournamentId}`, "layout");
  redirect(`${base(tournamentId)}?cancelled=${items.length}${at(matchId)}`);
}
