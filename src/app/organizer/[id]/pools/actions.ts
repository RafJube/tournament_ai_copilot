"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { MAX_POOLS } from "@/domain";
import { requireTournamentRole } from "@/lib/auth/guards";
import { getI18n } from "@/lib/i18n/server";
import { loadPlanning } from "@/lib/organizer/load";
import { rebuildPools } from "@/lib/organizer/planning";

const base = (id: string) => `/organizer/${id}/pools`;
const done = (id: string): never => {
  revalidatePath(base(id));
  redirect(base(id));
};
const fail = (id: string, key: string): never => redirect(`${base(id)}?error=${key}`);

const countSchema = z.object({ tournamentId: z.guid(), poolCount: z.coerce.number().int().min(1).max(MAX_POOLS) });
const generateSchema = z.object({ tournamentId: z.guid() });
const moveSchema = z.object({ tournamentId: z.guid(), teamId: z.guid(), poolId: z.union([z.guid(), z.literal("")]) });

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
  const parsed = generateSchema.safeParse({ tournamentId: formData.get("tournamentId") });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId } = parsed.data;
  await requireTournamentRole(tournamentId, "organizer");

  const { t } = await getI18n();
  const failure = await rebuildPools(tournamentId, t.planning.poolPrefix);
  if (failure) fail(tournamentId, failure);
  done(tournamentId);
}

export async function moveTeam(formData: FormData) {
  const parsed = moveSchema.safeParse({ tournamentId: formData.get("tournamentId"), teamId: formData.get("teamId"), poolId: formData.get("poolId") });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId, teamId, poolId } = parsed.data;
  await requireTournamentRole(tournamentId, "organizer");

  const { supabase, matches } = await loadPlanning(tournamentId);
  if (matches.length > 0) fail(tournamentId, "matchesExist");

  // composite FK (pool_id, tournament_id) rejects a pool of another tournament
  const { error } = await supabase.from("teams").update({ pool_id: poolId === "" ? null : poolId }).eq("id", teamId).eq("tournament_id", tournamentId);
  if (error) fail(tournamentId, "generic");
  done(tournamentId);
}
