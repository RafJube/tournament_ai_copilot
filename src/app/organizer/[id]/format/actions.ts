"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { validateProposal } from "@/domain/formatProposals";
import { requireTournamentRole } from "@/lib/auth/guards";
import {
  buildProposalRequest,
  buildStoredResult,
  callFormatWebhook,
  constraintsFrom,
  insertErrorKey,
  mergeProposalIntoRules,
  storedResultSchema,
  webhookConfigIssue,
  webhookErrorKey,
  type FormatErrorKey,
} from "@/lib/formats/pipeline";
import { getI18n } from "@/lib/i18n/server";
import { checkApplyFormat, rebuildPools, rebuildSchedule } from "@/lib/organizer/planning";
import { createClient } from "@/lib/supabase/server";
import { loadEndsAt } from "@/lib/tournaments/endsAt";
import { canEditTournament, isFormatLocked } from "@/lib/tournaments/schemas";

type Supabase = Awaited<ReturnType<typeof createClient>>;

// Everything the request needs, read fresh from the database (never from the form).
async function loadContext(supabase: Supabase, tournamentId: string) {
  const { data: tournament } = await supabase
    .from("tournaments")
    .select("name, status, capacity, rules, format_description, discipline_id, starts_at")
    .eq("id", tournamentId)
    .maybeSingle();
  if (!tournament) return null;
  const [{ data: sport }, { count }, { data: isAdmin }] = await Promise.all([
    supabase.from("disciplines").select("slug, name, default_rules, rule_limits").eq("id", tournament.discipline_id).maybeSingle(),
    supabase.from("fields").select("id", { count: "exact", head: true }).eq("tournament_id", tournamentId).eq("is_available", true),
    supabase.rpc("is_platform_admin"),
  ]);
  if (!sport) return null;
  return { tournament, sport, fieldCount: count ?? 0, isAdmin: isAdmin === true, endsAt: await loadEndsAt(supabase, tournamentId) };
}

// Step 1 of the AI process: ask n8n for 3 proposals, validate them with code, store the validated result.
export async function generateProposals(formData: FormData) {
  const idCheck = z.guid().safeParse(formData.get("tournamentId"));
  if (!idCheck.success) redirect("/dashboard");
  const tournamentId = idCheck.data;
  const base = `/organizer/${tournamentId}/format`;
  const fail = (key: FormatErrorKey): never => redirect(`${base}?error=${key}`);
  await requireTournamentRole(tournamentId, "organizer");

  const { locale } = await getI18n();
  const supabase = await createClient();
  const context = await loadContext(supabase, tournamentId);
  if (!context) redirect("/dashboard");
  const { tournament, sport, fieldCount, isAdmin } = context;
  if (isFormatLocked(tournament.status) || !canEditTournament(tournament.status, isAdmin)) fail("notDraft");
  if (!tournament.capacity) fail("noCapacity");
  if (fieldCount < 1) fail("noFields");

  const request = buildProposalRequest({
    tournament: { name: tournament.name, capacity: tournament.capacity as number, rules: tournament.rules, formatDescription: tournament.format_description, startsAt: tournament.starts_at, endsAt: context.endsAt },
    sport: { slug: sport.slug, name: sport.name, defaultRules: sport.default_rules, ruleLimits: sport.rule_limits },
    fieldCount,
    locale,
  });

  const webhook = { url: process.env.N8N_FORMAT_WEBHOOK_URL, secret: process.env.N8N_WEBHOOK_SECRET };
  // not configured: stop here, without consuming an attempt of the daily quota
  const issue = webhookConfigIssue(webhook);
  if (issue) return redirect(`${base}?error=notConfigured&detail=${issue}`);

  // The row is created BEFORE calling the model: every call counts for the daily quota (enforced by the database).
  const { data: row, error: insertError } = await supabase.from("format_proposal_requests").insert({ tournament_id: tournamentId }).select("id").single();
  if (insertError || !row) return fail(insertError ? insertErrorKey(insertError) : "generic");

  const result = await callFormatWebhook(request, webhook);
  if (!result.ok) {
    await supabase.from("format_proposal_requests").update({ status: "failed" }).eq("id", row.id);
    const why = result.detail ? `&why=${encodeURIComponent(result.detail)}` : "";
    return redirect(`${base}?error=${webhookErrorKey(result.reason)}${why}`);
  }

  const stored = buildStoredResult(result.data, request, { interpretationOmitted: result.interpretationOmitted });
  const done = stored.accepted.length > 0;
  await supabase.from("format_proposal_requests").update({ status: done ? "done" : "failed", result: stored }).eq("id", row.id);
  if (!done) return fail("noValid");

  revalidatePath(base);
  redirect(`${base}?generated=1`);
}

const chooseSchema = z.object({ tournamentId: z.guid(), requestId: z.guid(), index: z.coerce.number().int().min(0).max(2) });

// Step 2: the organizer chooses. The proposal is validated AGAIN against the current constraints (the tournament
// may have changed since) and only then written to the tournament rules. Human validation = this click.
export async function chooseProposal(formData: FormData) {
  const parsed = chooseSchema.safeParse({
    tournamentId: formData.get("tournamentId") ?? undefined,
    requestId: formData.get("requestId") ?? undefined,
    index: formData.get("index") ?? undefined,
  });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId, requestId, index } = parsed.data;
  const base = `/organizer/${tournamentId}/format`;
  const fail = (key: FormatErrorKey): never => redirect(`${base}?error=${key}`);
  await requireTournamentRole(tournamentId, "organizer");

  const supabase = await createClient();
  const context = await loadContext(supabase, tournamentId);
  if (!context) redirect("/dashboard");
  const { tournament, sport, fieldCount, isAdmin } = context;
  if (isFormatLocked(tournament.status) || !canEditTournament(tournament.status, isAdmin)) fail("notDraft");
  if (!tournament.capacity) fail("noCapacity");

  const { data: row } = await supabase
    .from("format_proposal_requests")
    .select("id, status, result")
    .eq("id", requestId)
    .eq("tournament_id", tournamentId)
    .maybeSingle();
  const stored = row?.status === "done" ? storedResultSchema.safeParse(row.result) : null;
  const chosen = stored?.success ? stored.data.accepted[index] : undefined;
  if (!chosen) return fail("generic");

  const { locale } = await getI18n();
  const request = buildProposalRequest({
    tournament: { name: tournament.name, capacity: tournament.capacity as number, rules: tournament.rules, formatDescription: tournament.format_description, startsAt: tournament.starts_at, endsAt: context.endsAt },
    sport: { slug: sport.slug, name: sport.name, defaultRules: sport.default_rules, ruleLimits: sport.rule_limits },
    fieldCount,
    locale,
  });
  const check = validateProposal({ rules: chosen.overrides }, { defaultRules: request.sport.defaultRules, ruleLimits: request.sport.ruleLimits }, constraintsFrom(request));
  if (!check.ok) return fail("stale");

  const { data, error } = await supabase
    .from("tournaments")
    .update({ rules: mergeProposalIntoRules(tournament.rules, check.overrides) })
    .eq("id", tournamentId)
    .select("id");
  if (error || !data || data.length !== 1) return fail("generic");
  await supabase.from("format_proposal_requests").update({ chosen_index: index }).eq("id", requestId);

  // every organizer tab reads the rules (pool count on "Pools", durations on "Schedule", the sync notice...):
  // invalidate them all, otherwise a tab visited earlier keeps showing the old values from the browser cache
  revalidatePath(`/organizer/${tournamentId}`, "layout");
  redirect(`${base}?chosen=1`);
}

const applySchema = z.object({ tournamentId: z.guid(), confirm: z.preprocess((value) => value === "yes", z.boolean()) });

// Step 3: put the chosen format into the pools and the schedule, in one guided action.
// Nothing is deleted before every check has passed; replacing existing pools or matches needs an explicit
// confirmation (checked here, not only on the screen). A match in progress or finished blocks the operation.
export async function applyFormat(formData: FormData) {
  const parsed = applySchema.safeParse({ tournamentId: formData.get("tournamentId") ?? undefined, confirm: formData.get("confirm") ?? undefined });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId, confirm } = parsed.data;
  const base = `/organizer/${tournamentId}/format`;
  const fail = (key: FormatErrorKey): never => redirect(`${base}?error=${key}`);
  await requireTournamentRole(tournamentId, "organizer");

  const supabase = await createClient();
  const context = await loadContext(supabase, tournamentId);
  if (!context) redirect("/dashboard");
  if (isFormatLocked(context.tournament.status) || !canEditTournament(context.tournament.status, context.isAdmin)) fail("notDraft");

  const check = await checkApplyFormat(tournamentId);
  if (!check.ok) return fail(check.failure === "matchesExist" || check.failure === "noPools" ? "generic" : check.failure);
  if (check.hasExisting && !confirm) return fail("confirm");

  const { t } = await getI18n();
  if (check.existingMatches > 0) {
    const removed = await supabase.from("matches").delete().eq("tournament_id", tournamentId);
    if (removed.error) return fail("generic");
  }
  const poolsFailure = await rebuildPools(tournamentId, t.planning.poolPrefix, { poolCount: check.poolCount });
  if (poolsFailure) return fail(poolsFailure === "matchesExist" || poolsFailure === "noPools" ? "generic" : poolsFailure);
  const scheduleFailure = await rebuildSchedule(tournamentId);
  if (scheduleFailure) return fail(scheduleFailure === "matchesExist" || scheduleFailure === "noPools" ? "generic" : scheduleFailure);

  revalidatePath(`/organizer/${tournamentId}`, "layout");
  redirect(`${base}?planned=1`);
}
