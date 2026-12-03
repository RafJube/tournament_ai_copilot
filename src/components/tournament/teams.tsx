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
        <section key={g.key} className="rounded-2xl border bg-card p-4 shadow-sm">
          <h3 className="mb-2 font-display text-2xl font-bold">{g.title}</h3>
          <ul className="flex flex-col gap-1 text-base">
            {g.teams.map((team) => (
              <li key={team.id}>{team.name}</li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
