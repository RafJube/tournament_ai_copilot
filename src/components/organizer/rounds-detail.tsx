import { buildLaterRounds, poolLetter, roundPoolName, type Source } from "@/domain";
import { getI18n } from "@/lib/i18n/server";
import { parseSource, type PlanningContext } from "@/lib/organizer/load";
import type { RoundsOverview } from "@/lib/organizer/rounds";
import { poolColor } from "@/lib/poolColors";
import { makeKnockoutLabeler, makeSourceLabeler } from "@/lib/sourceLabel";

// Rounds 2..N on the "Pools" screen, each with its detail: its pools, or the matches of its bracket. The planning exists from the
// start: a team not known yet is named by where it will come from ("1st Poule A", "Best 3rd"); once known, by its name. Before the
// planning is generated, the same detail is drawn from the plan (buildLaterRounds), so what is shown is what will be created.
type Row = { tour: number; stage: "pool" | "knockout"; pool: number | null; bracket: number | null; round: number | null; slot: number | null; a: string; b: string; known: boolean };

export async function RoundsDetail({ planning, overview }: { planning: PlanningContext; overview: RoundsOverview }) {
  if (overview.plan.length < 2) return null;
  const { t, locale } = await getI18n();
  const f = t.planning.finals;
  const name = new Map(planning.teams.map((x) => [x.id, x.name]));
  const accepted = planning.teams.filter((x) => x.status === "accepted");
  const prefix = t.planning.poolPrefix;
  const planned = planning.matches.some((m) => (m.tour ?? 1) > 1);

  // the matches of the later rounds: the real ones, or (not planned yet) the ones the plan will create
  const projection = planned
    ? null
    : buildLaterRounds({
        rounds: overview.plan,
        firstRoundPoolSizes: planning.pools.length > 0 ? planning.pools.map((p) => accepted.filter((x) => x.pool_id === p.id).length) : Array.from({ length: overview.plan[0].pools }, () => Math.floor(accepted.length / overview.plan[0].pools)),
        firstRoundEnd: new Date(0), fieldIds: ["f"], matchMinutes: 1, breakMinutes: 0,
      });
  const laterPoolNames = planned
    ? planning.laterPools.map((p) => ({ name: p.name, tour: p.tour }))
    : (projection?.pools ?? []).map((p) => ({ name: roundPoolName(prefix, poolLetter(p.index), p.tour), tour: p.tour }));
  const firstPoolNames = planning.pools.length > 0 ? planning.pools.map((p) => ({ name: p.name, tour: 1 })) : Array.from({ length: overview.plan[0].pools }, (_, i) => ({ name: `${prefix} ${poolLetter(i)}`, tour: 1 }));

  const knockoutRounds = (planned
    ? planning.matches.filter((m) => m.stage === "knockout" && m.bracket && m.round_no != null).map((m) => ({ tour: m.tour ?? 2, bracket: m.bracket as number, round: m.round_no as number, slot: (m.slot ?? 0) as number }))
    : (projection?.matches ?? []).filter((m) => m.stage === "knockout").map((m) => ({ tour: m.tour, bracket: m.bracket as number, round: m.round as number, slot: m.slot as number })));
  const sourceLabel = makeSourceLabeler({ pools: [...firstPoolNames, ...laterPoolNames], knockoutRounds, t, locale });
  const roundLabel = makeKnockoutLabeler(knockoutRounds, t);
  const who = (teamId: string | null, source: Source | null) => (teamId ? (name.get(teamId) ?? "?") : sourceLabel(source));

  const rows: Row[] = planned
    ? planning.matches.filter((m) => (m.tour ?? 1) > 1).map((m) => {
        const index = m.pool_id ? planning.laterPools.findIndex((p) => p.id === m.pool_id) : -1;
        return { tour: m.tour ?? 2, stage: m.stage ?? "pool", pool: index >= 0 ? index : null, bracket: m.bracket ?? null, round: m.round_no ?? null, slot: m.slot ?? null, a: who(m.team_a, parseSource(m.source_a)), b: who(m.team_b, parseSource(m.source_b)), known: m.team_a !== null && m.team_b !== null };
      })
    : (projection?.matches ?? []).map((m) => ({ tour: m.tour, stage: m.stage, pool: m.laterPool, bracket: m.bracket, round: m.round, slot: m.slot, a: sourceLabel(m.sourceA), b: sourceLabel(m.sourceB), known: false }));

  return (
    <>
      {overview.plan.slice(1).map((setting) => {
        const own = rows.filter((r) => r.tour === setting.tour);
        const heading = (
          <h2 className="font-display text-2xl font-bold">
            {f.roundTitle.replace("{n}", String(setting.tour))} · {setting.type === "pools" ? f.tourPools : f.tourKnockout}
            {!planned ? <span className="ml-2 text-sm font-normal text-muted-foreground">{f.projectedNote}</span> : null}
          </h2>
        );
        if (own.length === 0) {
          return (
            <section key={setting.tour} className="flex flex-col gap-3 border-t pt-6" aria-label={f.roundTitle.replace("{n}", String(setting.tour))}>
              {heading}
              <p className="text-sm text-muted-foreground">{f.waitingPools}</p>
            </section>
          );
        }
        if (setting.type === "pools") {
          // the pools of the round (their order = their index among the later pools), with the teams (or where they come from)
          const poolIndexes = [...new Set(own.map((r) => r.pool))].filter((x): x is number => x !== null).sort((a, b) => a - b);
          const namesOf = (index: number) => laterPoolNames[index]?.name ?? `${prefix} ${poolLetter(index)}`;
          return (
            <section key={setting.tour} className="flex flex-col gap-3 border-t pt-6" aria-label={f.roundTitle.replace("{n}", String(setting.tour))}>
              {heading}
              <div className="grid gap-3 sm:grid-cols-2">
                {poolIndexes.map((index, i) => {
                  const members = new Map<string, string>();
                  for (const r of own.filter((x) => x.pool === index)) { members.set(r.a, r.a); members.set(r.b, r.b); }
                  return <PoolCard key={index} title={namesOf(index)} colorIndex={i} items={[...members.values()]} muted={!own.some((r) => r.pool === index && r.known)} />;
                })}
              </div>
            </section>
          );
        }
        // a bracket round: the matches, round by round
        const brackets = [...new Set(own.map((r) => r.bracket ?? 1))].sort();
        return (
          <section key={setting.tour} className="flex flex-col gap-3 border-t pt-6" aria-label={f.roundTitle.replace("{n}", String(setting.tour))}>
            {heading}
            {brackets.map((b) => (
              <div key={b} className="flex flex-col gap-2">
                <h3 className="font-medium">{b === 1 ? f.bracket1 : f.bracket2}</h3>
                <ul className="flex flex-col gap-1.5">
                  {own
                    .filter((r) => (r.bracket ?? 1) === b)
                    .sort((x, y) => (x.round ?? 0) - (y.round ?? 0) || (x.slot ?? 0) - (y.slot ?? 0))
                    .map((r) => (
                      <li key={`${r.round}-${r.slot}`} className="flex flex-wrap items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
                        <span className="rounded-full bg-navy px-2.5 py-0.5 text-xs font-bold text-white">{roundLabel(setting.tour, b, r.round ?? 0).split(" · ")[1]}</span>
                        <span className={`font-display text-lg font-semibold ${r.known ? "" : "italic text-muted-foreground"}`}>
                          {r.a} <span className="font-sans text-sm font-normal not-italic text-muted-foreground">vs</span> {r.b}
                        </span>
                      </li>
                    ))}
                </ul>
              </div>
            ))}
          </section>
        );
      })}
    </>
  );
}

function PoolCard({ title, colorIndex, items, muted = false }: { title: string; colorIndex: number; items: string[]; muted?: boolean }) {
  const color = poolColor(colorIndex);
  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
      <p className={`px-3 py-1.5 text-sm font-bold ${color.header}`}>{title}</p>
      <ul className="flex flex-col gap-1 p-3">
        {items.map((item, i) => (
          <li key={`${item}-${i}`} className={`rounded-md bg-muted px-2.5 py-1.5 text-sm ${muted ? "italic text-muted-foreground" : "font-medium"}`}>{item}</li>
        ))}
      </ul>
    </div>
  );
}
