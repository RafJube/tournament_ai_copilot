import type { StandingRow } from "@/domain/standings";
import type { Messages } from "@/lib/i18n/fr";

export type PoolStandings = { poolId: string; poolName: string; rows: (StandingRow & { teamName: string })[] };

// Standings of every pool, from the finished matches (computed on the server by the domain engine).
// A table per pool; it scrolls sideways on a narrow phone rather than squeezing the numbers.
export function Standings({ groups, labels }: { groups: PoolStandings[]; labels: Messages["tournament"]["standings"] }) {
  const anyTie = groups.some((group) => group.rows.some((row) => row.tied));
  return (
    <div className="flex flex-col gap-4">
      {groups.map((group) => (
        <div key={group.poolId} className="flex flex-col gap-2">
          <h3 className="font-medium">{group.poolName}</h3>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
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
                  <tr key={row.teamId} className="border-b last:border-0">
                    <td className="px-2 py-2 text-left tabular-nums">{row.rank}{row.tied ? "=" : ""}</td>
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
        </div>
      ))}
      <p className="text-xs text-muted-foreground">{labels.legend}{anyTie ? ` ${labels.tied}` : ""}</p>
    </div>
  );
}
