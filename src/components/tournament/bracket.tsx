import { knockoutRoundName } from "@/domain";
import { formatShortDate, formatTime } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { publicLabelers } from "@/lib/tournaments/publicLabels";
import type { PublicTournament } from "@/lib/tournaments/public";

type Match = PublicTournament["matches"][number];

// The knockout round(s) as a tree: one column per round (1/16, 1/8, quarter-finals, semi-finals, final), one tree per bracket. The
// size of the bracket follows the number of teams: its first round is whatever the teams fill (1/4 with 8 teams, 1/8 with 16...),
// with byes when the number of teams is not a power of two. The whole bracket exists from the start: a match whose teams are not
// known yet names them by where they come from ("1st Poule A", "Winner of Semi-finals 1", "Best 3rd"). Before the planning is
// generated, the same bracket is drawn from the plan.
export async function Bracket({ tournament }: { tournament: PublicTournament }) {
  const { t, locale } = await getI18n();
  const f = t.planning.finals;
  const labels = publicLabelers(tournament, t, locale);
  const knockoutRounds = tournament.rounds.plan.filter((r) => r.type === "knockout");

  if (knockoutRounds.length === 0) {
    return <p className="rounded-xl bg-muted p-8 text-center text-muted-foreground">{t.tournament.finalsNone}</p>;
  }

  return (
    <div className="flex flex-col gap-10">
      {knockoutRounds.map((round) => {
        const own = tournament.matches.filter((m) => m.stage === "knockout" && m.tour === round.tour);
        const planned = own.length > 0;
        // the cells of the trees: the real matches, or the matches of the plan (their teams named by their source)
        type Cell = { bracket: number; round: number; slot: number; names: [string, string]; unknown: [boolean, boolean]; match?: Match };
        const cells: Cell[] = planned
          ? own.map((m) => ({ bracket: m.bracket ?? 1, round: m.roundNo ?? 0, slot: m.slot ?? 0, names: [labels.teamA(m), labels.teamB(m)], unknown: [m.teamAId === null, m.teamBId === null], match: m }))
          : tournament.rounds.projected
              .filter((m) => m.stage === "knockout" && m.tour === round.tour)
              .map((m) => ({ bracket: m.bracket ?? 1, round: m.round ?? 0, slot: m.slot ?? 0, names: [labels.source(m.sourceA), labels.source(m.sourceB)], unknown: [true, true] }));
        if (cells.length === 0) return <p key={round.tour} className="rounded-xl bg-muted p-8 text-center text-muted-foreground">{t.tournament.finalsExpected}</p>;
        const brackets = [...new Set(cells.map((c) => c.bracket))].sort((a, b) => a - b);
        return (
          <div key={round.tour} className="flex flex-col gap-6">
            <h2 className="font-display text-xl font-bold">{f.roundTitle.replace("{n}", String(round.tour))}{!planned ? <span className="ml-2 text-sm font-normal text-muted-foreground">{f.projectedNote}</span> : null}</h2>
            {brackets.map((bracket) => {
              const mine = cells.filter((c) => c.bracket === bracket);
              const rounds = Math.max(...mine.map((c) => c.round)) + 1;
              return (
                <section key={bracket} className="flex flex-col gap-3" aria-label={bracket === 1 ? f.bracket1 : f.bracket2}>
                  <h3 className="font-display text-2xl font-bold">{bracket === 1 ? f.bracket1 : f.bracket2}</h3>
                  <div className="flex gap-4 overflow-x-auto pb-2">
                    {Array.from({ length: rounds }, (_, r) => {
                      // the name follows the teams still in the round: final (2), 1/2 (4), 1/4 (8), 1/8 (16)...
                      const label = knockoutRoundName(2 ** (rounds - r));
                      const title = label.name === "round_of" ? f.rounds.round_of.replace("{n}", String(label.of)) : f.rounds[label.name];
                      const count = 2 ** (rounds - r - 1);
                      return (
                        <div key={r} className="flex min-w-64 flex-1 flex-col justify-around gap-3">
                          <h4 className="text-sm font-bold uppercase tracking-wide text-muted-foreground">{title}</h4>
                          {Array.from({ length: count }, (_, slot) => {
                            const cell = mine.find((c) => c.round === r && c.slot === slot);
                            return <BracketCard key={slot} match={cell?.match} names={cell?.names ?? null} unknown={cell?.unknown ?? [true, true]} bye={r === 0 && !cell} locale={locale} labels={{ tbd: t.tournament.finalsTbd, bye: t.tournament.finalsBye, status: t.tournament.matchStatus }} />;
                          })}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

function BracketCard({ match, names, unknown, bye, locale, labels }: {
  match?: Match; names: [string, string] | null; unknown: [boolean, boolean]; bye: boolean; locale: "fr" | "en";
  labels: { tbd: string; bye: string; status: Record<Match["status"], string> };
}) {
  const live = match?.status === "in_progress";
  const done = match?.status === "done" && match.scoreA !== null && match.scoreB !== null;
  const rows: { name: string; score: number | null; won: boolean; muted: boolean }[] = match
    ? [
        { name: names?.[0] ?? match.teamA, score: match.scoreA, won: done && match.scoreA! > match.scoreB!, muted: unknown[0] },
        { name: names?.[1] ?? match.teamB, score: match.scoreB, won: done && match.scoreB! > match.scoreA!, muted: unknown[1] },
      ]
    : bye
      ? [{ name: labels.bye, score: null, won: false, muted: true }]
      : names
        ? names.map((name) => ({ name, score: null, won: false, muted: true }))
        : [{ name: labels.tbd, score: null, won: false, muted: true }, { name: labels.tbd, score: null, won: false, muted: true }];
  return (
    <article className={`overflow-hidden rounded-xl border bg-card shadow-sm ${live ? "border-court ring-1 ring-court" : ""} ${match?.status === "cancelled" ? "opacity-60" : ""}`}>
      {rows.map((row, i) => (
        <div key={i} className={`flex items-center justify-between gap-2 px-3 py-2 ${i === 0 ? "border-b" : ""} ${row.won ? "bg-navy text-white" : ""}`}>
          <span className={`min-w-0 truncate font-display text-lg leading-tight ${row.won ? "font-bold" : "font-semibold"} ${row.muted ? "font-normal italic text-muted-foreground" : ""}`}>{row.name}</span>
          {row.score !== null ? <span className="font-display text-xl font-bold tabular-nums">{row.score}</span> : null}
        </div>
      ))}
      {match ? (
        <p className="flex flex-wrap items-center justify-between gap-1 border-t bg-muted px-3 py-1 text-xs text-muted-foreground">
          <span>{formatShortDate(match.startsAt, locale)} · {formatTime(match.startsAt, locale)}{match.fieldName ? ` · ${match.fieldName}` : ""}</span>
          <span className={`rounded-full px-2 py-0.5 font-bold ${live ? "bg-court text-white" : ""}`}>{labels.status[match.status]}</span>
        </p>
      ) : null}
    </article>
  );
}
