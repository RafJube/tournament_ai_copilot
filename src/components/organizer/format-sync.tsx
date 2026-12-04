import Link from "next/link";
import { compareFormatWithPlanning, effectivePoolCount, missingTeamCount, placeholderNames, resolveRules, type SyncIssue } from "@/domain";
import { PendingSubmit } from "@/components/ui/pending-submit";
import { applyFormat } from "@/app/organizer/[id]/format/actions";
import { getI18n } from "@/lib/i18n/server";
import { describeSyncIssue } from "@/lib/organizer/syncText";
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
  const { t } = await getI18n();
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
  const accepted = planning.teams.filter((team) => team.status === "accepted" && !team.is_placeholder).length;
  const missing = missingTeamCount(planning.tournament.capacity, accepted);
  const emptyNames = placeholderNames(Math.min(missing, 3), accepted, t.planning.emptyTeamPrefix, planning.teams.filter((team) => !team.is_placeholder).map((team) => team.name));
  const acceptedAll = planning.teams.filter((team) => team.status === "accepted").length; // empty teams play too
  const issues = compareFormatWithPlanning({ rules, acceptedTeams: acceptedAll, poolCount: planning.pools.length, matches: planning.matches.map(toDomainMatch) });
  const offerFill = canApply && missing > 0; // pools and schedule can be generated for the wanted number of teams
  if (issues.length === 0 && !showInSync && !offerFill) return null;

  const s = t.planning.sync;
  const fill = (text: string, values: Record<string, number>) => Object.entries(values).reduce((acc, [k, v]) => acc.replace(`{${k}}`, String(v)), text);
  const describe = (issue: SyncIssue): string => describeSyncIssue(issue, s);
  const effective = effectivePoolCount(rules.pool_count, acceptedAll);
  const capped = effective !== null && effective < rules.pool_count;
  const existingPools = planning.pools.length;
  const existingMatches = planning.matches.length;

  return (
    <section className={`flex flex-col gap-3 rounded-lg border p-4 ${issues.length === 0 ? "" : "border-amber-500/50"}`} aria-label={s.title}>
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
        <p className="text-sm text-muted-foreground">{fill(s.capped, { requested: rules.pool_count, accepted: acceptedAll, effective })}</p>
      ) : null}
      {canApply && (issues.length > 0 || offerFill) ? (
        // nothing to apply when the pools and the schedule already follow the format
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
          {missing > 0 ? (
            <fieldset className="flex flex-col gap-2 text-sm">
              <legend className="font-medium">{s.fillTitle}</legend>
              <label className="flex items-start gap-2">
                <input type="radio" name="fill" value="real" defaultChecked className="mt-0.5 size-4" />
                <span>{fill(s.fillReal, { real: accepted })}</span>
              </label>
              <label className="flex items-start gap-2">
                <input type="radio" name="fill" value="empty" className="mt-0.5 size-4" />
                <span>{s.fillEmpty.replace("{missing}", String(missing)).replace("{capacity}", String(planning.tournament.capacity)).replace("{names}", `${emptyNames.join(", ")}${missing > emptyNames.length ? "…" : ""}`)}</span>
              </label>
              <p className="text-xs text-muted-foreground">{s.fillHelp}</p>
            </fieldset>
          ) : null}
          <PendingSubmit pendingLabel={s.applying} pendingHint={s.applyingHint}>{s.apply}</PendingSubmit>
        </form>
      ) : issues.length > 0 ? (
        <Link href={`/organizer/${tournamentId}/format`} className="text-sm underline underline-offset-4">
          {s.goFormat}
        </Link>
      ) : null}
    </section>
  );
}
