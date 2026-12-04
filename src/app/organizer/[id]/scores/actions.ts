"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { entryConfig, maxSets, parseCount, resolveRules, validateEntry } from "@/domain";
import { requireTournamentRole } from "@/lib/auth/guards";
import { loadPlanning } from "@/lib/organizer/load";
import { resolveReferencesQuietly } from "@/lib/organizer/rounds";

// scores are entered on the merged "Les matchs" page (/schedule)
const base = (id: string) => `/organizer/${id}/schedule`;
const fail = (id: string, key: string, matchId?: string): never =>
  redirect(`${base(id)}?error=${key}${matchId ? `&m=${matchId}` : ""}${matchId ? `#match-${matchId}` : ""}`);

const schema = z.object({
  tournamentId: z.guid(),
  matchId: z.guid(),
  intent: z.enum(["start", "live", "finish"]),
});

const UNDEFINED_COLUMN = "42703"; // migration 0012 not applied

// start / live score / finish (or correction of a finished match). The sport's definition decides what is valid
// (domain/scoreEntry.ts); the database checks the data is coherent (matches_set_scores_valid) and RLS who may write.
export async function saveResultAction(formData: FormData) {
  const parsed = schema.safeParse({
    tournamentId: formData.get("tournamentId"), matchId: formData.get("matchId"), intent: formData.get("intent"),
  });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId, matchId, intent } = parsed.data;
  await requireTournamentRole(tournamentId, "organizer");

  const { supabase, tournament, matches } = await loadPlanning(tournamentId);
  const match = matches.find((m) => m.id === matchId);
  if (!tournament || !match) fail(tournamentId, "generic");
  const { data: row } = await supabase.from("tournaments").select("status").eq("id", tournamentId).maybeSingle();
  if (!row || row.status === "draft") fail(tournamentId, "draft", matchId);
  if (match!.status === "cancelled") fail(tournamentId, "cancelled", matchId);
  // a match of a later round waits for its teams: nothing can be started or entered before they are known
  if (match!.team_a === null || match!.team_b === null) fail(tournamentId, "teamsUnknown", matchId);
  // a forfeited match is settled (the database refuses it too); the column exists once migration 0014 is applied
  const forfeit = await supabase.from("matches").select("forfeit_team_id").eq("id", matchId).maybeSingle();
  if (forfeit.data?.forfeit_team_id) fail(tournamentId, "forfeited", matchId);

  let rules;
  try {
    rules = resolveRules(tournament!.disciplineRules, tournament!.rules);
  } catch {
    return fail(tournamentId, "generic", matchId);
  }
  const cfg = entryConfig(rules);

  let update: Record<string, unknown>;
  if (intent === "start") {
    if (match!.status !== "scheduled") fail(tournamentId, "generic", matchId);
    update = { status: "in_progress", score_a: 0, score_b: 0, ...(cfg.trackSetPoints ? { set_scores: null } : {}) };
  } else {
    if (intent === "live" && match!.status === "done") fail(tournamentId, "generic", matchId); // use "finish" to correct
    const sets = Array.from({ length: cfg.kind === "sets" && cfg.trackSetPoints ? maxSets(cfg) : 0 }, (_, i) => [
      parseCount(formData.get(`set${i + 1}a`)),
      parseCount(formData.get(`set${i + 1}b`)),
    ] as const);
    // final phase: somebody has to win (no draw, whatever the sport allows in the pools)
    const result = validateEntry(match!.stage === "knockout" ? { ...cfg, allowDraw: false } : cfg, { scoreA: parseCount(formData.get("scoreA")), scoreB: parseCount(formData.get("scoreB")), sets }, intent === "finish");
    if (!result.ok) return fail(tournamentId, result.error, matchId);
    update = {
      status: intent === "finish" ? "done" : "in_progress",
      score_a: result.scoreA,
      score_b: result.scoreB,
      ...(cfg.trackSetPoints ? { set_scores: result.sets } : {}),
    };
  }

  // the sets are written together with the scores (the database checks they agree); in one statement
  // the real moment a match is finished is recorded once (a later correction keeps it); needs migration 0017
  const finishing = intent === "finish" && match!.status !== "done";
  let { data, error } = await supabase.from("matches").update(finishing ? { ...update, finished_at: new Date().toISOString() } : update).eq("id", matchId).eq("tournament_id", tournamentId).select("id");
  if (finishing && (error?.code === "42703" || error?.code === "PGRST204")) {
    ({ data, error } = await supabase.from("matches").update(update).eq("id", matchId).eq("tournament_id", tournamentId).select("id"));
  }
  if (error?.code === UNDEFINED_COLUMN) fail(tournamentId, "needMigration", matchId);
  if (error || !data || data.length !== 1) fail(tournamentId, "generic", matchId);

  // a finished match may complete a pool or decide a bracket match: fill in the teams of the later rounds
  if (intent === "finish") await resolveReferencesQuietly(tournamentId);
  revalidatePath(base(tournamentId));
  revalidatePath(`/t/${tournament!.slug}`);
  redirect(`${base(tournamentId)}?saved=${matchId}#match-${matchId}`);
}
