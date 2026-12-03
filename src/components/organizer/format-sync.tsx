import Link from "next/link";
import { compareFormatWithPlanning, effectivePoolCount, resolveRules, type SyncIssue } from "@/domain";
import { Button } from "@/components/ui/button";
import { applyFormat } from "@/app/organizer/[id]/format/actions";
import { getI18n } from "@/lib/i18n/server";
import { toDomainMatch, type PlanningContext } from "@/lib/organizer/load";

// Tells the organizer whether the pools and the schedule follow the format chosen on the "AI format" tab.
// Silent when no format was chosen. On the format tab it also offers the guided "apply" action.
export async function FormatSyncNotice({
  tournamentId,
  planning,
  canApply = false,
  showInSync = false,
}: {
  tournamentId: string;
  planning: PlanningContext;
  canApply?: boolean;
  showInSync?: boolean;
}) {
  const { data: chosen } = await planning.supabase
    .from("format_proposal_requests")
    .select("id")
    .eq("tournament_id", tournamentId)
    .not("chosen_index", "is", null)
    .limit(1)
    .maybeSingle();
  if (!chosen || !planning.tournament) return null;

  let rules;
  try {
    rules = resolveRules(planning.tournament.disciplineRules, planning.tournament.rules);
  } catch {
    return null;
  }
  const accepted = planning.teams.filter((team) => team.status === "accepted").length;
  const issues = compareFormatWithPlanning({ rules, acceptedTeams: accepted, poolCount: planning.pools.length, matches: planning.matches.map(toDomainMatch) });
  if (issues.length === 0 && !showInSync) return null;

  const { t } = await getI18n();
  const s = t.planning.sync;
  const fill = (text: string, values: Record<string, number>) => Object.entries(values).reduce((acc, [k, v]) => acc.replace(`{${k}}`, String(v)), text);
  const describe = (issue: SyncIssue): string => {
    switch (issue.kind) {
      case "pools_missing": return fill(s.poolsMissing, { expected: issue.expected });
      case "pools_differ": return fill(s.poolsDiffer, { actual: issue.actual, expected: issue.expected });
      case "schedule_missing": return s.scheduleMissing;
      case "duration_differs": return fill(s.durationDiffers, { actual: issue.actual, expected: issue.expected });
      case "break_differs": return fill(s.breakDiffers, { actual: issue.actual, expected: issue.expected });
    }
  };
  const effective = effectivePoolCount(rules.pool_count, accepted);
  const capped = effective !== null && effective < rules.pool_count;
  const existingPools = planning.pools.length;
  const existingMatches = planning.matches.length;

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-amber-500/50 p-4" aria-label={s.title}>
      <h2 className="font-medium">{s.title}</h2>
      {issues.length === 0 ? (
        <p className="text-sm">{s.inSync}</p>
      ) : (
        <ul className="list-disc pl-5 text-sm">
          {issues.map((issue) => (
            <li key={issue.kind}>{describe(issue)}</li>
          ))}
        </ul>
      )}
      {capped && effective !== null ? (
        <p className="text-sm text-muted-foreground">{fill(s.capped, { requested: rules.pool_count, accepted, effective })}</p>
      ) : null}
      {canApply ? (
        <form action={applyFormat} className="flex flex-col gap-3">
          <input type="hidden" name="tournamentId" value={tournamentId} />
          {existingPools > 0 || existingMatches > 0 ? (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="confirm" value="yes" required className="mt-0.5 size-4" />
              <span>
                {fill(s.willReplace, { pools: existingPools, matches: existingMatches })} {s.confirm}
              </span>
            </label>
          ) : null}
          <div>
            <Button type="submit">{s.apply}</Button>
          </div>
        </form>
      ) : issues.length > 0 ? (
        <Link href={`/organizer/${tournamentId}/format`} className="text-sm underline underline-offset-4">
          {s.goFormat}
        </Link>
      ) : null}
    </section>
  );
}
