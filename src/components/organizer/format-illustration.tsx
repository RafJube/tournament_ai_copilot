import type { ReactNode } from "react";
import { poolLetter } from "@/domain";
import { poolColor } from "@/lib/poolColors";

export type FormatIllustrationLabels = {
  kickerDefault: string;
  titleDefault: string;
  steps: { chosen: string; chosenHelp: string; applied: string; appliedHelp: string; notApplied: string; notAppliedHelp: string; changed: string; changedHelp: string };
  differencesTitle: string;
  title: string; // "Format choisi"
  poolPrefix: string; // "Poule"
  teams: string; // "{n} équipes"
  teamsOne: string; // "{n} équipe"
  match: string; // "Match {n} min"
  pause: string; // "Pause {n} min"
  noPause: string;
  matches: string; // "Matchs"
  total: string; // "Durée estimée"
  fields: string; // "Terrains"
  forTeams: string; // "calculé pour {teams} équipes (capacité maximale)"
  fits: string; // "Tient dans l'horaire souhaité ({budget})"
  over: string; // "Dépasse de {over} l'horaire souhaité ({budget})"
};

export type FormatIllustrationProps = {
  title: string;
  summary?: string;
  badge?: string;
  poolSizes: number[];
  matchCount: number;
  matchMinutes: number;
  breakMinutes: number;
  totalMinutes: number | null;
  fieldCount: number;
  teamsCount?: number;
  scoring: string[]; // "2 sets gagnants", "21 points par set"…
  budgetMinutes?: number | null;
  overrunMinutes?: number;
  applied: boolean | null; // do the pools and the schedule follow this format? null = no AI proposal chosen: no steps shown
  kicker?: string;
  settingsChanged?: boolean; // the rules in force are no longer those of the chosen proposal
  differences?: string[]; // what differs (from the chosen proposal, from the pools / the schedule)
  action?: ReactNode; // a link next to the badge (e.g. "Choose or change the format")
  labels: FormatIllustrationLabels;
};

const fill = (text: string, values: Record<string, string | number>) => Object.entries(values).reduce((acc, [k, v]) => acc.replace(`{${k}}`, String(v)), text);
const hours = (minutes: number) => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;

// The chosen format at a glance: the pools drawn with their teams (one square per team, the pool colour), the rhythm of a
// match (play / pause in proportion) and the key figures. Purely visual: it only shows numbers the code already validated.
export function FormatIllustration(p: FormatIllustrationProps) {
  const l = p.labels;
  const cycle = Math.max(1, p.matchMinutes + p.breakMinutes);
  const tiles: [string, string][] = [
    [l.matches, String(p.matchCount)],
    ...(p.totalMinutes !== null ? [[l.total, hours(p.totalMinutes)] as [string, string]] : []),
    [l.fields, String(p.fieldCount)],
  ];
  return (
    <section className="flex flex-col gap-4 overflow-hidden rounded-xl border bg-card p-4 shadow-sm" aria-label={l.title}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-court">{p.kicker ?? l.title}</p>
          <h2 className="font-display text-2xl font-bold leading-tight">{p.title}</h2>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {p.badge ? <span className="rounded-full bg-navy px-2.5 py-0.5 text-xs font-bold text-white">{p.badge}</span> : null}
          {p.action}
        </div>
      </div>
      {/* two distinct steps: choosing a proposal updates the RULES; applying it builds the pools and the schedule */}
      {p.applied === null ? null : (
      <ol className="grid gap-2 text-sm sm:grid-cols-2">
        <li className={`flex items-start gap-2 rounded-lg px-3 py-2 ${p.settingsChanged ? "border border-amber-500/60" : "bg-muted"}`}>
          <span className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${p.settingsChanged ? "bg-amber-500" : "bg-green-600"}`} aria-hidden>{p.settingsChanged ? "!" : "✓"}</span>
          <span><strong>1. {p.settingsChanged ? l.steps.changed : l.steps.chosen}</strong> : {p.settingsChanged ? l.steps.changedHelp : l.steps.chosenHelp}</span>
        </li>
        <li className={`flex items-start gap-2 rounded-lg px-3 py-2 ${p.applied ? "bg-muted" : "border border-amber-500/60"}`}>
          <span className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${p.applied ? "bg-green-600" : "bg-amber-500"}`} aria-hidden>{p.applied ? "✓" : "!"}</span>
          <span><strong>2. {p.applied ? l.steps.applied : l.steps.notApplied}</strong> : {p.applied ? l.steps.appliedHelp : l.steps.notAppliedHelp}</span>
        </li>
      </ol>
      )}
      {p.differences && p.differences.length > 0 ? (
        <div className="rounded-lg border border-amber-500/60 p-3 text-sm">
          <p className="font-semibold">{l.differencesTitle}</p>
          <ul className="mt-1 list-disc pl-5">{p.differences.map((d) => <li key={d}>{d}</li>)}</ul>
        </div>
      ) : null}
      {p.summary && !p.settingsChanged ? <p className="text-sm text-muted-foreground">{p.summary}</p> : null}

      {/* the pools, side by side: a square per team */}
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(Math.max(p.poolSizes.length, 1), 4)}, minmax(0, 1fr))` }}>
        {p.poolSizes.map((size, index) => {
          const color = poolColor(index);
          return (
            <div key={index} className="overflow-hidden rounded-lg border">
              <p className={`px-2 py-1 text-xs font-bold ${color.header}`}>{l.poolPrefix} {poolLetter(index)}</p>
              <div className="flex flex-col gap-2 p-2">
                <div className="flex flex-wrap gap-1" aria-hidden>
                  {Array.from({ length: size }, (_, i) => <span key={i} className={`size-4 rounded ${color.dot}`} />)}
                </div>
                <p className="text-xs text-muted-foreground">{fill(size === 1 ? l.teamsOne : l.teams, { n: size })}</p>
              </div>
            </div>
          );
        })}
      </div>

      {p.teamsCount ? <p className="-mt-2 text-xs text-muted-foreground">{fill(l.forTeams, { teams: p.teamsCount })}</p> : null}

      {/* the rhythm: a match, then the pause, in proportion */}
      <div className="flex flex-col gap-1">
        <div className="flex h-7 overflow-hidden rounded-md text-[11px] font-semibold">
          <div className="flex items-center justify-center bg-navy px-2 text-white" style={{ flexGrow: p.matchMinutes, flexBasis: 0 }}>{fill(l.match, { n: p.matchMinutes })}</div>
          {p.breakMinutes > 0 ? (
            <div className="flex items-center justify-center bg-muted px-2 text-muted-foreground" style={{ flexGrow: p.breakMinutes, flexBasis: 0, minWidth: "4.5rem" }}>{fill(l.pause, { n: p.breakMinutes })}</div>
          ) : null}
        </div>
        {p.breakMinutes === 0 ? <p className="text-xs text-muted-foreground">{l.noPause}</p> : <span className="sr-only">{cycle}</span>}
      </div>

      <dl className="grid grid-cols-3 gap-2 text-center">
        {tiles.map(([label, value]) => (
          <div key={label} className="rounded-lg bg-muted px-2 py-2">
            <dd className="font-display text-xl font-bold leading-none tabular-nums">{value}</dd>
            <dt className="mt-1 text-[11px] font-medium text-muted-foreground">{label}</dt>
          </div>
        ))}
      </dl>
      {p.scoring.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {p.scoring.map((part) => <li key={part} className="rounded-full border px-2.5 py-0.5 text-xs font-semibold">{part}</li>)}
        </ul>
      ) : null}
      {p.budgetMinutes !== null && p.budgetMinutes !== undefined ? (
        p.overrunMinutes && p.overrunMinutes > 0 ? (
          <p className="text-sm font-medium text-amber-700 dark:text-amber-400">{fill(l.over, { over: hours(p.overrunMinutes), budget: hours(p.budgetMinutes) })}</p>
        ) : (
          <p className="text-sm font-medium text-green-700 dark:text-green-400">{fill(l.fits, { budget: hours(p.budgetMinutes) })}</p>
        )
      ) : null}
    </section>
  );
}
