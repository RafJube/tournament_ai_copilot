import { getI18n } from "@/lib/i18n/server";
import type { RoundsOverview } from "@/lib/organizer/rounds";

// The rounds after the first, on "Les matchs": where each one stands. The whole planning exists from the start; the teams of a
// later round are filled in by themselves when the pools / matches they depend on are finished.
export async function FinalsPanel({ overview }: { tournamentId: string; overview: RoundsOverview }) {
  if (overview.plan.length < 2) return null;
  const { t } = await getI18n();
  const f = t.planning.finals;
  return (
    <section className="flex flex-col gap-2 rounded-xl border bg-card p-4 shadow-sm" aria-label={f.title}>
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-court">{f.kicker}</p>
        <h2 className="font-display text-2xl font-bold leading-tight">{f.title}</h2>
      </div>
      <p className="text-sm text-muted-foreground">{f.autoHelp}</p>
      <ul className="flex flex-col gap-1.5 text-sm">
        {overview.tours.map((v) => (
          <li key={v.tour} className="flex flex-wrap items-center gap-2">
            <strong>{f.roundTitle.replace("{n}", String(v.tour))}</strong>
            <span>· {v.setting.type === "pools" ? f.tourPools : f.tourKnockout}</span>
            <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold">
              {v.matchCount === 0 ? f.notPlanned : v.complete ? f.stateComplete : v.waitingForTeams > 0 ? f.stateWaitingTeams.replace("{n}", String(v.waitingForTeams)) : f.stateGenerated}
            </span>
            {v.matchCount > 0 ? <span className="text-xs text-muted-foreground">{f.matchesPlayed.replace("{done}", String(v.doneCount)).replace("{total}", String(v.matchCount))}</span> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
