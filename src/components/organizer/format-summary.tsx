import Link from "next/link";
import { resolveRules, summarizeFormat } from "@/domain";
import { getI18n } from "@/lib/i18n/server";
import { toDomainMatch, type PlanningContext } from "@/lib/organizer/load";

const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((acc, [key, value]) => acc.replace(`{${key}}`, String(value)), text);

const duration = (minutes: number) => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;

// Synthesis of the format that applies to the tournament, shown on the Pools and Schedule tabs.
// It reads the real rules (sport defaults completed by the tournament), so it is always the format in force.
export async function FormatSummary({ tournamentId, planning }: { tournamentId: string; planning: PlanningContext }) {
  if (!planning.tournament) return null;
  let rules;
  try {
    rules = resolveRules(planning.tournament.disciplineRules, planning.tournament.rules);
  } catch {
    return null; // incomplete rules: the other screens already report it
  }
  const { data: chosen } = await planning.supabase
    .from("format_proposal_requests")
    .select("id")
    .eq("tournament_id", tournamentId)
    .not("chosen_index", "is", null)
    .limit(1)
    .maybeSingle();

  const summary = summarizeFormat({
    rules,
    poolsCreated: planning.pools.length,
    acceptedTeams: planning.teams.filter((team) => team.status === "accepted").length,
    capacity: planning.tournament.capacity,
    availableFields: planning.fields.filter((f) => f.is_available).length,
    matches: planning.matches.map(toDomainMatch),
  });

  const { t } = await getI18n();
  const s = t.planning.summary;
  const scoring = [
    summary.scoring.setsToWin !== undefined ? fill(s.setsToWin, { n: summary.scoring.setsToWin }) : null,
    summary.scoring.pointsPerSet !== undefined ? fill(s.pointsPerSet, { n: summary.scoring.pointsPerSet }) : null,
    summary.scoring.pointsToWin !== undefined ? fill(s.pointsToWin, { n: summary.scoring.pointsToWin }) : null,
  ].filter((part): part is string => part !== null);

  const rows: [string, string][] = [
    [s.sport, planning.tournament.sportName],
    [s.pools, `${summary.poolCount} (${summary.poolsCreated > 0 ? fill(s.poolsCreated, { created: summary.poolsCreated }) : s.poolsNone})`],
    [s.teams, summary.capacity ? fill(s.teamsOf, { accepted: summary.acceptedTeams, capacity: summary.capacity }) : fill(s.teamsAccepted, { accepted: summary.acceptedTeams })],
    [s.fields, String(summary.availableFields)],
    [s.matches, fill(s.matchLine, { duration: summary.matchDurationMinutes, break: summary.breakMinutes })],
  ];
  if (scoring.length > 0) rows.push([s.scoring, scoring.join(" · ")]);
  rows.push([
    s.schedule,
    summary.scheduledMatches > 0 && summary.scheduleMinutes !== null
      ? fill(s.scheduleLine, { count: summary.scheduledMatches, duration: duration(summary.scheduleMinutes) })
      : s.scheduleNone,
  ]);

  return (
    <section className="flex flex-col gap-3 rounded-lg border p-4" aria-label={s.title}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-medium">{s.title}</h2>
        <Link href={`/organizer/${tournamentId}/format`} className="text-sm underline underline-offset-4">
          {s.edit}
        </Link>
      </div>
      <p className="text-sm text-muted-foreground">{s.structure}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">
        {s.source} : {chosen ? s.sourceAi : s.sourceDefault}
      </p>
    </section>
  );
}
