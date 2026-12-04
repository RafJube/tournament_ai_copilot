"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { containersFromTeams, isStartedMatch, layoutVersion, MAX_POOLS } from "@/domain";
import { requireTournamentRole } from "@/lib/auth/guards";
import { getI18n } from "@/lib/i18n/server";
import { loadPlanning } from "@/lib/organizer/load";
import { createClient } from "@/lib/supabase/server";
import { rebuildPools } from "@/lib/organizer/planning";

const base = (id: string) => `/organizer/${id}/pools`;
const done = (id: string): never => {
  revalidatePath(base(id));
  redirect(base(id));
};
const fail = (id: string, key: string): never => redirect(`${base(id)}?error=${key}`);

const countSchema = z.object({ tournamentId: z.guid(), poolCount: z.coerce.number().int().min(1).max(MAX_POOLS) });
const generateSchema = z.object({ tournamentId: z.guid(), fill: z.preprocess((value) => value === "empty", z.boolean()) });
const clearSchema = z.object({ tournamentId: z.guid(), confirm: z.preprocess((value) => value === "yes", z.boolean()) });

export async function savePoolCount(formData: FormData) {
  const parsed = countSchema.safeParse({ tournamentId: formData.get("tournamentId"), poolCount: formData.get("poolCount") });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId, poolCount } = parsed.data;
  await requireTournamentRole(tournamentId, "organizer");

  const { supabase, tournament } = await loadPlanning(tournamentId);
  if (!tournament) redirect("/dashboard");
  const rules = typeof tournament.rules === "object" && tournament.rules !== null ? (tournament.rules as Record<string, unknown>) : {};
  const { error } = await supabase.from("tournaments").update({ rules: { ...rules, pool_count: poolCount } }).eq("id", tournamentId);
  if (error) fail(tournamentId, "generic");
  done(tournamentId);
}

// (Re)creates the pools from rules.pool_count and spreads the accepted teams (registration order).
export async function generatePools(formData: FormData) {
  const parsed = generateSchema.safeParse({ tournamentId: formData.get("tournamentId"), fill: formData.get("fill") ?? undefined });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId, fill } = parsed.data; // fill: complete with empty teams up to the wanted number of teams
  await requireTournamentRole(tournamentId, "organizer");

  const { t } = await getI18n();
  const failure = await rebuildPools(tournamentId, t.planning.poolPrefix, fill ? { fill: { teamPrefix: t.planning.emptyTeamPrefix } } : {});
  if (failure) fail(tournamentId, failure);
  done(tournamentId);
}

// Unlocks the pools: the schedule depends on them, so it is deleted (after an explicit confirmation, re-checked here).
// A match in progress or finished is never deleted.
export async function clearScheduleFromPools(formData: FormData) {
  const parsed = clearSchema.safeParse({ tournamentId: formData.get("tournamentId") ?? undefined, confirm: formData.get("confirm") ?? undefined });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId, confirm } = parsed.data;
  await requireTournamentRole(tournamentId, "organizer");
  if (!confirm) fail(tournamentId, "invalid");

  const { supabase, matches } = await loadPlanning(tournamentId);
  if (matches.some((m) => isStartedMatch(m.status))) fail(tournamentId, "locked");
  const { error } = await supabase.from("matches").delete().eq("tournament_id", tournamentId);
  if (error) fail(tournamentId, "generic");
  // the pools of the later rounds only exist with their matches (migration 0024: pools.tour; before it nothing to delete)
  const laterPools = await supabase.from("pools").delete().eq("tournament_id", tournamentId).gt("tour", 1);
  if (laterPools.error && laterPools.error.code !== "42703") fail(tournamentId, "generic");
  revalidatePath(`/organizer/${tournamentId}`, "layout");
  redirect(base(tournamentId));
}

export type LayoutResult = { ok: true } | { ok: false; error: "matchesExist" | "invalid" | "stale" | "generic" };

const layoutSchema = z.object({
  tournamentId: z.guid(),
  expected: z.string().max(40_000), // the layout version the screen believes the server holds
  items: z
    .array(z.object({ team_id: z.guid(), pool_id: z.guid().nullable(), position: z.number().int().min(0).max(999) }))
    .max(1000),
});

// Drag and drop on the Pools board: every team's pool and position in ONE database transaction (all or nothing).
// Called from the browser as a function, so it answers with a result instead of redirecting.
// The role is re-checked here; the database function re-checks the role, the matches and every team.
export async function saveTeamsLayout(input: unknown): Promise<LayoutResult> {
  const parsed = layoutSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { tournamentId, items } = parsed.data;
  if (new Set(items.map((item) => item.team_id)).size !== items.length) return { ok: false, error: "invalid" };
  await requireTournamentRole(tournamentId, "organizer");

  const supabase = await createClient();

  // optimistic concurrency: the change is only valid on top of the layout the screen was showing
  const current = await loadPlanning(tournamentId);
  const accepted = current.teams.filter((team) => team.status === "accepted");
  const serverVersion = layoutVersion(containersFromTeams(current.pools.map((p) => p.id), accepted));
  if (serverVersion !== parsed.data.expected) return { ok: false, error: "stale" };

  const { error } = await supabase.rpc("save_teams_layout", { p_tournament_id: tournamentId, p_items: items });
  if (error) {
    if (error.message.includes("matches_exist")) return { ok: false, error: "matchesExist" };
    if (error.message.includes("invalid_layout")) return { ok: false, error: "invalid" };
    return { ok: false, error: "generic" };
  }
  revalidatePath(`/organizer/${tournamentId}`, "layout");
  return { ok: true };
}
