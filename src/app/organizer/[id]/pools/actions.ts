"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { assignPools, MAX_POOLS, poolLetter } from "@/domain";
import { requireTournamentRole } from "@/lib/auth/guards";
import { getI18n } from "@/lib/i18n/server";
import { loadPlanning } from "@/lib/organizer/load";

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
  const { supabase, tournament, teams, matches } = await loadPlanning(tournamentId);
  if (!tournament) redirect("/dashboard");
  if (matches.length > 0) fail(tournamentId, "matchesExist");

  const raw = (tournament.rules as Record<string, unknown> | null)?.pool_count;
  const poolCount = typeof raw === "number" && Number.isInteger(raw) && raw >= 1 && raw <= MAX_POOLS ? raw : 1;
  const accepted = teams.filter((team) => team.status === "accepted").map((team) => team.id);

  // old pools go away (teams.pool_id is set to null by the foreign key), then new ones are created
  const removed = await supabase.from("pools").delete().eq("tournament_id", tournamentId);
  if (removed.error) fail(tournamentId, "generic");

  const created = await supabase
    .from("pools")
    .insert(Array.from({ length: poolCount }, (_, i) => ({ tournament_id: tournamentId, name: `${t.planning.poolPrefix} ${poolLetter(i)}`, position: i + 1 })))
    .select("id, position")
    .order("position");
  if (created.error || !created.data) fail(tournamentId, "generic");

  const split = assignPools(accepted, poolCount);
  for (const [index, teamIds] of split.entries()) {
    if (teamIds.length === 0) continue;
    const poolId = created.data![index].id;
    const { error } = await supabase.from("teams").update({ pool_id: poolId }).in("id", teamIds).eq("tournament_id", tournamentId);
    if (error) fail(tournamentId, "generic");
  }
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
