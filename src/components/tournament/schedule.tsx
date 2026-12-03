import { getI18n } from "@/lib/i18n/server";
import { formatTimeRange } from "@/lib/format";
import type { PublicTournament } from "@/lib/tournaments/public";

type Props = Pick<PublicTournament, "pools" | "matches">;

export async function Schedule({ pools, matches }: Props) {
  const { t, locale } = await getI18n();
  if (matches.length === 0) {
    return <p className="text-sm text-muted-foreground">{t.tournament.noMatches}</p>;
  }

  const groups = [
    ...pools.map((p) => ({ key: p.id, title: p.name, items: matches.filter((m) => m.poolId === p.id) })),
    { key: "none", title: t.tournament.unassigned, items: matches.filter((m) => !m.poolId) },
  ].filter((g) => g.items.length > 0);

  return (
    <div className="flex flex-col gap-6">
      {groups.map((g) => (
        <section key={g.key} aria-labelledby={`pool-${g.key}`} className="flex flex-col gap-2">
          <h3 id={`pool-${g.key}`} className="font-medium">
            {g.title}
          </h3>
          <ul className="flex flex-col gap-2">
            {g.items.map((m) => (
              <li
                key={m.id}
                className={`rounded-lg border p-3 ${m.status === "cancelled" ? "opacity-60" : ""}`}
              >
                <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
                  <span>{formatTimeRange(m.startsAt, m.endsAt, locale)}</span>
                  <span>{m.fieldName ?? "—"}</span>
                </div>
                <p className="mt-1 font-medium">
                  <span className={m.status === "cancelled" ? "line-through" : ""}>
                    {m.teamA} <span className="text-muted-foreground">vs</span> {m.teamB}
                  </span>
                  {m.scoreA !== null && m.scoreB !== null ? (
                    <span className="ml-2 tabular-nums">
                      {m.scoreA} – {m.scoreB}
                    </span>
                  ) : null}
                </p>
                {m.status !== "scheduled" ? (
                  <p className="mt-1 text-xs text-muted-foreground">{t.tournament.matchStatus[m.status]}</p>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
