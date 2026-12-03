import { formatTime } from "@/lib/format";
import { poolColor } from "@/lib/poolColors";
import { getI18n } from "@/lib/i18n/server";
import type { PublicTournament } from "@/lib/tournaments/public";

type Match = PublicTournament["matches"][number];

// score line of a match; the points of each set, when recorded, are shown under it
export function MatchCard({ m, highlight, poolName, poolIndex }: { m: Match; highlight?: string; poolName?: string; poolIndex?: number | null }) {
  const finished = m.status === "done";
  const live = m.status === "in_progress";
  const showScore = (finished || live) && m.scoreA !== null && m.scoreB !== null;
  const aWins = finished && showScore && m.scoreA! > m.scoreB!;
  const bWins = finished && showScore && m.scoreB! > m.scoreA!;
  const name = (n: string, id: string) =>
    id === highlight ? <mark className="rounded bg-sun/40 px-1 text-foreground">{n}</mark> : n;
  return (
    <article
      className={`flex flex-col gap-2 rounded-xl border bg-card p-3 ${live ? "border-court ring-1 ring-court" : ""} ${m.status === "cancelled" ? "opacity-60" : ""}`}
    >
      <div className="flex items-center justify-between gap-2 text-xs font-semibold text-muted-foreground">
        <span className="flex flex-wrap items-center gap-1.5">
          {m.fieldName ? <span>{m.fieldName}</span> : null}
          {poolName ? <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${poolColor(poolIndex).chip}`}>{poolName}</span> : null}
          {!m.fieldName && !poolName ? "—" : null}
        </span>
        <span className="flex items-center gap-1">
          {m.delayMinutes > 0 ? <DelayTag minutes={m.delayMinutes} /> : null}
          <MatchChip status={m.status} />
        </span>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-[17px]">
        <span className={`truncate ${aWins ? "font-bold" : ""} ${m.status === "cancelled" ? "line-through" : ""}`}>{name(m.teamA, m.teamAId)}</span>
        <span className="text-right font-display text-xl font-bold tabular-nums">{showScore ? m.scoreA : ""}</span>
        <span className={`truncate ${bWins ? "font-bold" : ""} ${m.status === "cancelled" ? "line-through" : ""}`}>{name(m.teamB, m.teamBId)}</span>
        <span className="text-right font-display text-xl font-bold tabular-nums">{showScore ? m.scoreB : ""}</span>
      </div>
      {m.status !== "cancelled" ? <EndLine m={m} /> : null}
      {m.forfeitTeamId ? <ForfeitNote teamName={m.forfeitTeamId === m.teamAId ? m.teamA : m.teamB} /> : null}
      {m.sets && m.sets.length > 0 ? (
        <p className="text-xs tabular-nums text-muted-foreground">{m.sets.map(([a, b]) => `${a}-${b}`).join(" · ")}</p>
      ) : null}
    </article>
  );
}

// end of the match: the real moment when finished, otherwise an ESTIMATE (planned end, pushed back by any delay)
async function EndLine({ m }: { m: Match }) {
  const { t, locale } = await getI18n();
  const text =
    m.status === "done"
      ? m.finishedAt ? t.tournament.endFinished.replace("{time}", formatTime(m.finishedAt, locale)) : t.tournament.endPlain.replace("{time}", formatTime(m.endsAt, locale))
      : t.tournament.endEstimated.replace("{time}", formatTime(m.endsAt, locale));
  return <p className="text-xs text-muted-foreground">{text}</p>;
}

async function ForfeitNote({ teamName }: { teamName: string }) {
  const { t } = await getI18n();
  return <p className="text-xs font-semibold text-destructive">{t.tournament.forfeitOf.replace("{team}", teamName)}</p>;
}

async function DelayTag({ minutes }: { minutes: number }) {
  const { t } = await getI18n();
  return <span className="rounded-full border border-amber-500 px-2 py-0.5 text-xs font-bold text-amber-700 dark:text-amber-400">{t.tournament.delayTag.replace("{n}", String(minutes))}</span>;
}

async function MatchChip({ status }: { status: Match["status"] }) {
  const { t } = await getI18n();
  const style =
    status === "done" ? "bg-muted text-muted-foreground"
    : status === "in_progress" ? "bg-court text-white"
    : status === "cancelled" ? "bg-destructive/10 text-destructive"
    : "bg-accent text-accent-foreground";
  return <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${style}`}>{t.tournament.matchStatus[status]}</span>;
}

// matches grouped by start time, like a scoreboard: big time on the left, cards on the right
export async function MatchesView({ tournament, teamId, hidePlayed }: { tournament: PublicTournament; teamId: string; hidePlayed: boolean }) {
  const { t, locale } = await getI18n();
  const poolName = new Map(tournament.pools.map((p) => [p.id, p.name]));
  const poolIndex = new Map(tournament.pools.map((p, i) => [p.id, i]));
  const teams = [...tournament.pools.flatMap((p) => p.teams), ...tournament.unassignedTeams].sort((a, b) => a.name.localeCompare(b.name));

  const nowKey = tournament.matches.find((m) => m.status === "in_progress")?.startsAt
    ?? tournament.matches.find((m) => m.status === "scheduled")?.startsAt;
  let visible = tournament.matches.filter((m) => !teamId || m.teamAId === teamId || m.teamBId === teamId);
  if (hidePlayed) visible = visible.filter((m) => m.status !== "done");
  const slots = new Map<string, Match[]>();
  for (const m of visible) slots.set(m.startsAt, [...(slots.get(m.startsAt) ?? []), m]);

  return (
    <div className="flex flex-col gap-4">
      <form method="get" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="tab" value="matches" />
        <label className="flex flex-col gap-1 text-sm font-semibold text-muted-foreground">
          {t.tournament.filters.team}
          <select name="team" defaultValue={teamId} className="h-11 rounded-lg border bg-card px-3 text-base">
            <option value="">{t.tournament.filters.allTeams}</option>
            {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
          </select>
        </label>
        <label className="flex h-11 items-center gap-2 text-sm font-semibold text-muted-foreground">
          <input type="checkbox" name="hide" value="1" defaultChecked={hidePlayed} className="size-4 accent-court" />
          {t.tournament.filters.hidePlayed}
        </label>
        <button type="submit" className="h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground">{t.tournament.filters.apply}</button>
      </form>

      {tournament.matches.length === 0 ? <p className="rounded-xl bg-muted p-8 text-center text-muted-foreground">{t.tournament.noMatches}</p> : null}

      {[...slots.entries()].map(([start, items]) => {
        const isNow = tournament.status === "running" && start === nowKey;
        return (
          <section key={start} className="grid gap-2 border-t pt-4 sm:grid-cols-[96px_minmax(0,1fr)] sm:gap-4">
            <div className={`font-display text-3xl font-bold leading-none ${isNow ? "text-court" : ""}`}>
              {formatTime(start, locale)}
              {isNow ? <small className="mt-1 block font-sans text-xs font-semibold">{t.tournament.slotNow}</small> : null}
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((m) => (
                <MatchCard key={m.id} m={m} highlight={teamId} poolName={m.poolId ? poolName.get(m.poolId) : undefined} poolIndex={m.poolId ? poolIndex.get(m.poolId) : null} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
