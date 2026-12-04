import { poolColor } from "@/lib/poolColors";
import type { OverallRow } from "@/domain/overallRanking";
import type { StandingRow } from "@/domain/standings";
import type { Messages } from "@/lib/i18n/fr";

export type PoolStandings = { poolId: string; poolName: string; rows: (StandingRow & { teamName: string })[] };

// Standings of every pool, from the finished matches (computed on the server by the domain engine).
// A table per pool; it scrolls sideways on a narrow phone rather than squeezing the numbers.
export function Standings({ groups, labels }: { groups: PoolStandings[]; labels: Messages["tournament"]["standings"] }) {
  const anyTie = groups.some((group) => group.rows.some((row) => row.tied));
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {groups.map((group, groupIndex) => (
        <section key={group.poolId} className="flex flex-col overflow-hidden rounded-2xl border bg-card shadow-sm">
          {/* the colour of the pool tag, as on every other screen */}
          <header className={`px-4 py-2 ${poolColor(groupIndex).header}`}>
            <h3 className="font-display text-2xl font-bold">{group.poolName}</h3>
          </header>
          <div className="overflow-x-auto p-4">
            <table className="w-full text-base">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b">
                  <th scope="col" className="w-7 px-2 py-2 text-left font-normal"><span className="sr-only">{labels.rank}</span>#</th>
                  <th scope="col" className="px-2 py-2 text-left font-normal">{labels.team}</th>
                  <th scope="col" className="px-1 py-2 text-right font-normal">{labels.played}</th>
                  <th scope="col" className="px-1 py-2 text-right font-normal">{labels.wins}</th>
                  <th scope="col" className="px-1 py-2 text-right font-normal">{labels.draws}</th>
                  <th scope="col" className="px-1 py-2 text-right font-normal">{labels.losses}</th>
                  <th scope="col" className="px-1 py-2 text-right font-normal">{labels.difference}</th>
                  <th scope="col" className="px-2 py-2 text-right font-semibold text-foreground">{labels.points}</th>
                </tr>
              </thead>
              <tbody>
                {group.rows.map((row) => (
                  <tr key={row.teamId} className={`border-b last:border-0 ${row.rank === 1 ? "bg-sun/15" : ""}`}>
                    <td className="px-2 py-2 text-left font-display text-lg font-bold tabular-nums">{row.rank}{row.tied ? "=" : ""}</td>
                    <td className="px-1 py-2 text-left font-medium">{row.teamName}</td>
                    <td className="px-1 py-2 text-right tabular-nums">{row.played}</td>
                    <td className="px-1 py-2 text-right tabular-nums">{row.wins}</td>
                    <td className="px-1 py-2 text-right tabular-nums">{row.draws}</td>
                    <td className="px-1 py-2 text-right tabular-nums">{row.losses}</td>
                    <td className="px-1 py-2 text-right tabular-nums">{row.difference > 0 ? `+${row.difference}` : row.difference}</td>
                    <td className="px-2 py-2 text-right font-semibold tabular-nums">{row.points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      <p className="text-xs text-muted-foreground lg:col-span-2">{labels.legend}{anyTie ? ` ${labels.tied}` : ""}</p>
    </div>
  );
}

// Overall ranking of the whole tournament (organizer's option): one table, every team, with its pool.
export function OverallStandings({ rows, criteria, poolOrder, labels, stageText }: { rows: OverallRow[]; criteria: readonly string[]; poolOrder: readonly string[]; labels: Messages["tournament"]["standings"]; stageText?: (row: OverallRow) => string | null }) {
  const poolIndexOf = new Map(poolOrder.map((id, index) => [id, index]));
  const names = labels.overallCriteria as Record<string, string>;
  const order = criteria.map((key) => names[key] ?? key).join(", ");
  return (
    <section className="flex flex-col gap-2 rounded-2xl border bg-card p-4 shadow-sm">
      <h3 className="font-display text-2xl font-bold">{labels.overallTitle}</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-base">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b">
              <th scope="col" className="w-7 px-2 py-2 text-left font-normal"><span className="sr-only">{labels.rank}</span>#</th>
              <th scope="col" className="px-2 py-2 text-left font-normal">{labels.team}</th>
              <th scope="col" className="px-1 py-2 text-left font-normal">{labels.pool}</th>
              <th scope="col" className="px-1 py-2 text-right font-normal">{labels.played}</th>
              <th scope="col" className="px-1 py-2 text-right font-normal">{labels.wins}</th>
              <th scope="col" className="px-1 py-2 text-right font-normal">{labels.draws}</th>
              <th scope="col" className="px-1 py-2 text-right font-normal">{labels.losses}</th>
              <th scope="col" className="px-1 py-2 text-right font-normal">{labels.difference}</th>
              <th scope="col" className="px-2 py-2 text-right font-semibold text-foreground">{labels.points}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.teamId} className={`border-b last:border-0 ${row.overallRank === 1 ? "bg-sun/15" : ""}`}>
                <td className="px-2 py-2 text-left font-display text-lg font-bold tabular-nums">{row.overallRank}{row.tied ? "=" : ""}</td>
                <td className="px-1 py-2 text-left font-medium">{row.teamName}{stageText && stageText(row) ? <span className="block text-xs font-semibold text-muted-foreground">{stageText(row)}</span> : null}</td>
                <td className="px-1 py-2 text-left"><span className={`rounded-full px-2 py-0.5 text-xs font-bold ${poolColor(poolIndexOf.get(row.poolId)).chip}`}>{row.poolName}</span></td>
                <td className="px-1 py-2 text-right tabular-nums">{row.played}</td>
                <td className="px-1 py-2 text-right tabular-nums">{row.wins}</td>
                <td className="px-1 py-2 text-right tabular-nums">{row.draws}</td>
                <td className="px-1 py-2 text-right tabular-nums">{row.losses}</td>
                <td className="px-1 py-2 text-right tabular-nums">{row.difference > 0 ? `+${row.difference}` : row.difference}</td>
                <td className="px-2 py-2 text-right font-semibold tabular-nums">{row.points}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">{(stageText ? labels.overallLegendRounds : labels.overallLegend).replace("{criteria}", order)}</p>
    </section>
  );
}
