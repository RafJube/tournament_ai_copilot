import { AutoFilterForm } from "@/components/ui/auto-filter-form";
import { ScoreBoxes, ScoreLine } from "@/components/match/score-line";
import { formatShortDate, formatTime } from "@/lib/format";
import { poolColor } from "@/lib/poolColors";
import { getI18n } from "@/lib/i18n/server";
import type { PublicTournament } from "@/lib/tournaments/public";

type Match = PublicTournament["matches"][number];

// Same card as the organizer's "Les matchs": a time panel (navy to play, orange live, grey finished) and, beside it,
// the field / pool / status tags and the score line. The points of each set, when recorded, are shown under it.
export async function MatchCard({ m, highlight, poolName, poolIndex }: { m: Match; highlight?: string; poolName?: string; poolIndex?: number | null }) {
  const { t, locale } = await getI18n();
  const finished = m.status === "done";
  const live = m.status === "in_progress";
  const cancelled = m.status === "cancelled";
  const showScore = (finished || live) && m.scoreA !== null && m.scoreB !== null;
  const aWins = finished && showScore && m.scoreA! > m.scoreB!;
  const bWins = finished && showScore && m.scoreB! > m.scoreA!;
  const name = (n: string, id: string) =>
    id === highlight ? <mark className="rounded bg-sun/40 px-1 text-foreground">{n}</mark> : n;
  const end = finished ? (m.finishedAt ?? m.endsAt) : m.endsAt;
  const endLabel = cancelled ? null : finished ? (m.finishedAt ? t.planning.schedule.endLabel.finished : t.planning.schedule.endLabel.plain) : t.planning.schedule.endLabel.estimated;
  return (
    <article
      className={`flex overflow-hidden rounded-xl border bg-card shadow-sm ${live ? "border-court ring-1 ring-court" : ""} ${cancelled ? "opacity-60" : ""}`}
    >
      <div
        className={`flex w-24 shrink-0 flex-col items-center justify-center gap-0.5 px-2 py-3 text-center ${
          live ? "bg-court text-white" : m.status === "scheduled" ? "bg-navy text-white" : "bg-muted text-muted-foreground"
        }`}
      >
        <span className="text-[11px] font-semibold uppercase tracking-wide opacity-80">{formatShortDate(m.startsAt, locale)}</span>
        <span className="font-display text-3xl font-bold leading-none tabular-nums">{formatTime(m.startsAt, locale)}</span>
        <span className="font-display text-lg font-semibold leading-none tabular-nums opacity-90">→ {formatTime(end, locale)}</span>
        {endLabel ? <span className="text-[10px] font-medium uppercase tracking-wide opacity-75">{endLabel}</span> : null}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2 p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {m.fieldName ? <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-bold">{m.fieldName}</span> : null}
          {poolName ? <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${poolColor(poolIndex).chip}`}>{poolName}</span> : null}
          <MatchChip status={m.status} />
          {m.delayMinutes > 0 ? <DelayTag minutes={m.delayMinutes} /> : null}
        </div>
        {showScore ? (
          <ScoreLine nameA={name(m.teamA, m.teamAId)} nameB={name(m.teamB, m.teamBId)} aWins={aWins} bWins={bWins}>
            {/* the final score first; the points of each set, smaller, underneath */}
            <div className="flex shrink-0 flex-col items-center gap-1">
              <ScoreBoxes a={m.scoreA} b={m.scoreB} aWins={aWins} bWins={bWins} />
              {m.sets && m.sets.length > 0 ? (
                <p className="text-xs tabular-nums text-muted-foreground">{m.sets.map(([a, b]) => `${a}-${b}`).join(" · ")}</p>
              ) : null}
            </div>
          </ScoreLine>
        ) : (
          <p className={`font-display text-xl font-semibold leading-tight ${cancelled ? "line-through" : ""}`}>
            {name(m.teamA, m.teamAId)} <span className="font-sans text-sm font-normal text-muted-foreground">vs</span> {name(m.teamB, m.teamBId)}
          </p>
        )}
        {m.forfeitTeamId ? <ForfeitNote teamName={m.forfeitTeamId === m.teamAId ? m.teamA : m.teamB} /> : null}
      </div>
    </article>
  );
}

async function ForfeitNote({ teamName }: { teamName: string }) {
  const { t } = await getI18n();
  return <p className="text-xs font-semibold text-destructive">{t.tournament.forfeitOf.replace("{team}", teamName)}</p>;
}

async function DelayTag({ minutes }: { minutes: number }) {
  const { t } = await getI18n();
  return <span className="rounded-full bg-amber-500 px-2.5 py-0.5 text-xs font-bold text-white">{t.tournament.delayTag.replace("{n}", String(minutes))}</span>;
}

async function MatchChip({ status }: { status: Match["status"] }) {
  const { t } = await getI18n();
  const style =
    status === "done" ? "bg-muted text-muted-foreground"
    : status === "in_progress" ? "bg-court text-white"
    : status === "cancelled" ? "bg-destructive/10 text-destructive"
    : "bg-accent text-accent-foreground";
  return <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${style}`}>{t.tournament.matchStatus[status]}</span>;
}

// the matches in start order, one card each (the time is on the card)
export async function MatchesView({ tournament, teamId, hidePlayed }: { tournament: PublicTournament; teamId: string; hidePlayed: boolean }) {
  const { t } = await getI18n();
  const poolName = new Map(tournament.pools.map((p) => [p.id, p.name]));
  const poolIndex = new Map(tournament.pools.map((p, i) => [p.id, i]));
  const teams = [...tournament.pools.flatMap((p) => p.teams), ...tournament.unassignedTeams].sort((a, b) => a.name.localeCompare(b.name));

  let visible = tournament.matches.filter((m) => !teamId || m.teamAId === teamId || m.teamBId === teamId);
  if (hidePlayed) visible = visible.filter((m) => m.status !== "done");

  return (
    <div className="flex flex-col gap-4">
      <AutoFilterForm className="flex flex-wrap items-end gap-3">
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
        <noscript><button type="submit" className="h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground">{t.tournament.filters.apply}</button></noscript>
      </AutoFilterForm>

      {tournament.matches.length === 0 ? <p className="rounded-xl bg-muted p-8 text-center text-muted-foreground">{t.tournament.noMatches}</p> : null}

      <div className="grid gap-3 lg:grid-cols-2">
        {visible.map((m) => (
          <MatchCard key={m.id} m={m} highlight={teamId} poolName={m.poolId ? poolName.get(m.poolId) : undefined} poolIndex={m.poolId ? poolIndex.get(m.poolId) : null} />
        ))}
      </div>
    </div>
  );
}
