import { poolColor } from "@/lib/poolColors";
import { getI18n } from "@/lib/i18n/server";
import type { PublicTournament } from "@/lib/tournaments/public";

type Props = Pick<PublicTournament, "pools" | "unassignedTeams">;

export async function Teams({ pools, unassignedTeams }: Props) {
  const { t } = await getI18n();
  const groups = [
    ...pools.map((p) => ({ key: p.id, title: p.name, teams: p.teams })),
    { key: "none", title: t.tournament.unassigned, teams: unassignedTeams },
  ].filter((g) => g.teams.length > 0);

  if (groups.length === 0) {
    return <p className="text-sm text-muted-foreground">{t.tournament.noTeams}</p>;
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {groups.map((g) => (
        <section key={g.key} className="overflow-hidden rounded-xl border bg-card shadow-sm">
          <header className={`flex items-baseline justify-between px-3 py-2 ${g.key === "none" ? poolColor(null).header : poolColor(pools.findIndex((p) => p.id === g.key)).header}`}>
            <h3 className="font-display text-xl font-bold">{g.title}</h3>
            <span className="text-xs font-semibold opacity-80">{g.teams.length}</span>
          </header>
          <ul className="flex flex-col divide-y">
            {g.teams.map((team, position) => (
              <li key={team.id} className="flex items-center gap-3 px-3 py-2">
                <span className="w-5 text-right font-display text-lg font-bold text-muted-foreground tabular-nums">{position + 1}</span>
                <span className="font-display text-lg font-semibold leading-tight">{team.name}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
