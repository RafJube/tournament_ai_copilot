import Link from "next/link";
import { compareFormatWithPlanning, effectiveRounds, estimateFeasibility, resolveRules, summarizeFormat } from "@/domain";
import { FormatIllustration } from "@/components/organizer/format-illustration";
import { storedResultSchema } from "@/lib/formats/pipeline";
import { getI18n } from "@/lib/i18n/server";
import { toDomainMatch, type PlanningContext } from "@/lib/organizer/load";
import { describeSyncIssue } from "@/lib/organizer/syncText";
import { loadEndsAt } from "@/lib/tournaments/endsAt";

// THE recap of the format in force, shared by every organizer screen (Format IA, Poules, Matchs) so they all show the
// same thing in the same way. It reads the real rules (sport defaults completed by the tournament) and what exists
// (pools, schedule): the numbers are those of the tournament as it is. Before any pool or match exists they are
// estimated for the tournament capacity, and the caption says so.
export async function FormatSummary({ tournamentId, planning, showEditLink = true }: { tournamentId: string; planning: PlanningContext; showEditLink?: boolean }) {
  if (!planning.tournament) return null;
  let rules;
  try {
    rules = resolveRules(planning.tournament.disciplineRules, planning.tournament.rules);
  } catch {
    return null; // incomplete rules: the other screens already report it
  }
  const { t } = await getI18n();
  const f = t.organizer.format;

  // the AI proposal chosen for this tournament, if any (its title and how faithful it is to the wish)
  const { data: chosenRow } = await planning.supabase
    .from("format_proposal_requests")
    .select("result, chosen_index")
    .eq("tournament_id", tournamentId)
    .eq("status", "done")
    .not("chosen_index", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const parsed = chosenRow ? storedResultSchema.safeParse(chosenRow.result) : null;
  const proposal = parsed?.success && chosenRow?.chosen_index != null ? (parsed.data.accepted[chosenRow.chosen_index] ?? null) : null;

  const accepted = planning.teams.filter((team) => team.status === "accepted");
  const fieldCount = planning.fields.filter((x) => x.is_available).length;
  const summary = summarizeFormat({
    rules,
    poolsCreated: planning.pools.length,
    acceptedTeams: accepted.length,
    capacity: planning.tournament.capacity,
    availableFields: fieldCount,
    matches: planning.matches.map(toDomainMatch),
  });
  const hasPlan = summary.scheduledMatches > 0 && summary.scheduleMinutes !== null;

  // what exists when there is something, otherwise an estimate for the capacity
  // before any pool or match exists: the whole tournament, every round, is estimated for the capacity
  const teamsBasis = planning.tournament.capacity ?? accepted.length;
  const estimate = estimateFeasibility(rules, teamsBasis, Math.max(fieldCount, 1));
  const poolSizes = planning.pools.length > 0
    ? planning.pools.map((p) => accepted.filter((team) => team.pool_id === p.id).length)
    : (estimate?.poolSizes ?? []);
  const matchCount = hasPlan ? summary.scheduledMatches : (estimate?.matchCount ?? 0);
  const totalMinutes = hasPlan ? summary.scheduleMinutes : (estimate?.totalMinutes ?? null);
  const estimated = !hasPlan && planning.pools.length === 0;

  const scoring = [
    summary.scoring.setsToWin !== undefined ? t.planning.summary.setsToWin.replace("{n}", String(summary.scoring.setsToWin)) : null,
    summary.scoring.pointsPerSet !== undefined ? t.planning.summary.pointsPerSet.replace("{n}", String(summary.scoring.pointsPerSet)) : null,
    summary.scoring.pointsToWin !== undefined ? t.planning.summary.pointsToWin.replace("{n}", String(summary.scoring.pointsToWin)) : null,
  ].filter((part): part is string => part !== null);
  // the rounds, when there are several: one tag each
  const plan = effectiveRounds(rules.rounds, rules.pool_count);
  if (plan.length > 1) plan.forEach((r) => scoring.unshift(`${f.illustration.roundTag.replace("{n}", String(r.tour)).replace("{type}", r.type === "pools" ? t.planning.finals.tourPools : t.planning.finals.tourKnockout)}`));

  // the time the organizer wants (desired end - start) against the real or estimated duration
  const endsAt = await loadEndsAt(planning.supabase, tournamentId);
  const budgetMinutes = endsAt ? Math.round((new Date(endsAt).getTime() - new Date(planning.tournament.startsAt).getTime()) / 60_000) : null;
  const overrun = budgetMinutes !== null && totalMinutes !== null ? Math.max(0, totalMinutes - budgetMinutes) : 0;

  // 1. the rules in force against the chosen proposal (the organizer may have changed the pool count since)
  const label = (key: string) => (f.settingLabels as Record<string, string>)[key] ?? key;
  const settingDiffs: string[] = [];
  if (proposal) {
    const { scoring: proposedScoring, ...flat } = proposal.overrides;
    const current = rules as Record<string, unknown>;
    for (const [key, value] of Object.entries(flat)) {
      if (typeof value === "number" && current[key] !== value) settingDiffs.push(f.illustration.changedLine.replace("{label}", label(key)).replace("{current}", String(current[key])).replace("{chosen}", String(value)));
    }
    const currentScoring = (typeof rules.scoring === "object" && rules.scoring !== null ? rules.scoring : {}) as Record<string, unknown>;
    for (const [key, value] of Object.entries(proposedScoring ?? {})) {
      if (typeof value === "number" && currentScoring[key] !== value) settingDiffs.push(f.illustration.changedLine.replace("{label}", label(`scoring.${key}`)).replace("{current}", String(currentScoring[key])).replace("{chosen}", String(value)));
    }
  }
  // 2. the pools and the schedule against the rules in force
  const issues = compareFormatWithPlanning({ rules, acceptedTeams: accepted.length, poolCount: planning.pools.length, matches: planning.matches.map(toDomainMatch) });
  const applied = proposal ? issues.length === 0 && planning.matches.length > 0 : null;
  const differences = [...settingDiffs, ...issues.map((issue) => describeSyncIssue(issue, t.planning.sync))];

  return (
    <FormatIllustration
      kicker={proposal ? f.illustration.title : f.illustration.kickerDefault}
      title={proposal ? proposal.title : f.illustration.titleDefault}
      summary={proposal?.summary}
      badge={proposal ? f.fit[proposal.wish_fit] : undefined}
      action={showEditLink ? <Link href={`/organizer/${tournamentId}/format`} className="text-sm font-medium underline underline-offset-4">{t.planning.summary.edit}</Link> : undefined}
      poolSizes={poolSizes}
      matchCount={matchCount}
      matchMinutes={rules.match_duration_minutes}
      breakMinutes={rules.break_minutes}
      totalMinutes={totalMinutes}
      fieldCount={fieldCount}
      teamsCount={estimated ? teamsBasis : undefined}
      scoring={scoring}
      budgetMinutes={budgetMinutes}
      overrunMinutes={overrun}
      applied={applied}
      settingsChanged={settingDiffs.length > 0}
      differences={differences}
      labels={{ ...f.illustration, forTeams: f.forTeams, poolPrefix: t.planning.poolPrefix }}
    />
  );
}
