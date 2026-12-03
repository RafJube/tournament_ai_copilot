import { loadEndsAt } from "@/lib/tournaments/endsAt";
import { TournamentStatusBadge } from "@/components/tournament/status-badge";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { canStartMatch, detectConflicts, isStartedMatch, matchDelayMinutes, type Conflict } from "@/domain";
import Link from "next/link";
import { poolColor, poolColorMap } from "@/lib/poolColors";
import { FlashToast } from "@/components/ui/flash-toast";
import { OrganizerNav } from "@/components/organizer/organizer-nav";
import { Button } from "@/components/ui/button";
import { requireTournamentRole } from "@/lib/auth/guards";
import { formatShortDate, formatTime } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { loadPlanning, toDomainMatch } from "@/lib/organizer/load";
import { FormatSummary } from "@/components/organizer/format-summary";
import { FormatSyncNotice } from "@/components/organizer/format-sync";
import { SortableSchedule } from "@/components/organizer/sortable-schedule";
import { saveResultAction } from "../scores/actions";
import { cancelDelayAction, clearScheduleAction, delayMatchAction, generateScheduleAction, regenerateRemainingAction, relocateFieldMatchesAction, reorderSchedule, setMatchCancelledAction } from "./actions";

export default function SchedulePage({ params, searchParams }: PageProps<"/organizer/[id]/schedule">) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6">
      <Suspense fallback={null}>
        <Content params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const inputClass = "h-8 rounded-md border bg-background px-2 text-sm";

async function Content({ params, searchParams }: { params: PageProps<"/organizer/[id]/schedule">["params"]; searchParams: PageProps<"/organizer/[id]/schedule">["searchParams"] }) {
  const { t, locale } = await getI18n();
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();
  await requireTournamentRole(id, "organizer");

  const query = await searchParams;
  const errorKey = (Object.keys(t.planning.errors) as (keyof typeof t.planning.errors)[]).find((k) => k === query.error);
  const planning = await loadPlanning(id);
  const { tournament, pools, teams, fields, matches } = planning;

  // results of the finished matches, shown as text (set details and forfeit need migrations 0012 / 0014: fall back step by step)
  type ResultRow = { id: string; score_a: number | null; score_b: number | null; set_scores?: unknown; forfeit_team_id?: string | null };
  type ReadResult = { data: unknown[] | null; error: { code?: string } | null };
  let read: ReadResult = await planning.supabase.from("matches").select("id, score_a, score_b, set_scores, forfeit_team_id").eq("tournament_id", id);
  if (read.error?.code === "42703") read = await planning.supabase.from("matches").select("id, score_a, score_b, set_scores").eq("tournament_id", id);
  if (read.error?.code === "42703") read = await planning.supabase.from("matches").select("id, score_a, score_b").eq("tournament_id", id);
  const resultOf = new Map(((read.data ?? []) as ResultRow[]).map((r) => [r.id, r]));
  if (!tournament) notFound();

  const teamName = new Map(teams.map((x) => [x.id, x.name]));
  const poolName = new Map(pools.map((x) => [x.id, x.name]));
  const label = (matchId: string) => {
    const m = matches.find((x) => x.id === matchId);
    return m ? `${teamName.get(m.team_a) ?? "?"} – ${teamName.get(m.team_b) ?? "?"} (${formatTime(m.starts_at, locale)})` : matchId;
  };
  const unavailable = fields.filter((f) => !f.is_available).map((f) => f.id);
  const conflicts: Conflict[] = detectConflicts(matches.map(toDomainMatch), { unavailableFieldIds: unavailable });
  const describe = (c: Conflict) => {
    const ids = "matchIds" in c ? c.matchIds : [c.matchId];
    return `${t.planning.schedule.conflictTypes[c.type]} : ${ids.map(label).join(" / ")}`;
  };
  const hasMatches = matches.length > 0;
  const poolColors = poolColorMap(pools.map((p) => p.id));
  const domainMatches = matches.map(toDomainMatch);
  const { data: statusRow } = await planning.supabase.from("tournaments").select("status").eq("id", id).maybeSingle();
  const canStartHere = statusRow?.status === "open" || statusRow?.status === "running"; // not in a draft
  const hasStarted = matches.some((m) => isStartedMatch(m.status));
  const count = (key: string) => (typeof query[key] === "string" && /^\d+$/.test(query[key] as string) ? Number(query[key]) : null);
  const delayed = count("delayed");
  const regenerated = count("regenerated");
  const cancelledDelay = count("cancelled");
  const endsAt = await loadEndsAt(planning.supabase, id);
  const lastEnd = matches.filter((m) => m.status !== "cancelled").reduce<string | null>((acc, m) => (acc === null || m.ends_at > acc ? m.ends_at : acc), null);
  const overDesiredEnd = endsAt !== null && lastEnd !== null && new Date(lastEnd).getTime() > new Date(endsAt).getTime();
  const unavailableSet = new Set(unavailable);
  const strayCount = matches.filter((m) => m.status === "scheduled" && m.field_id !== null && unavailableSet.has(m.field_id)).length;
  const relocated = Number(typeof query.relocated === "string" ? query.relocated : "");

  return (
    <>
      <OrganizerNav id={id} current="schedule" />
      <header>
        <h1 className="text-xl font-semibold">{t.planning.schedule.title}</h1>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">{tournament.name} <TournamentStatusBadge tournamentId={id} /></p>
      </header>
      <FormatSummary tournamentId={id} planning={planning} />
      <FormatSyncNotice tournamentId={id} planning={planning} />

      {errorKey ? <FlashToast kind="error" text={t.planning.errors[errorKey]} /> : null}
      {Number.isInteger(relocated) && relocated > 0 ? <FlashToast text={(relocated === 1 ? t.planning.schedule.relocate.done : t.planning.schedule.relocate.doneMany).replace("{n}", String(relocated))} /> : null}
      {overDesiredEnd && endsAt && lastEnd ? (
        <p role="status" className="rounded-lg border border-amber-500/60 p-3 text-sm">
          {t.planning.schedule.endWarning.replace("{end}", formatTime(lastEnd, locale)).replace("{wished}", formatTime(endsAt, locale))}
        </p>
      ) : null}
      {delayed !== null ? <FlashToast text={delayed === 0 ? t.planning.schedule.delay.doneNone : (delayed === 1 ? t.planning.schedule.delay.done : t.planning.schedule.delay.doneMany).replace("{n}", String(delayed))} /> : null}
      {cancelledDelay !== null ? <FlashToast text={cancelledDelay === 0 ? t.planning.schedule.delay.cancelledNone : (cancelledDelay === 1 ? t.planning.schedule.delay.cancelled : t.planning.schedule.delay.cancelledMany).replace("{n}", String(cancelledDelay))} /> : null}
      {regenerated !== null ? <FlashToast text={regenerated === 0 ? t.planning.schedule.regenerateRemaining.none : (regenerated === 1 ? t.planning.schedule.regenerateRemaining.done : t.planning.schedule.regenerateRemaining.doneMany).replace("{n}", String(regenerated))} /> : null}
      {strayCount > 0 ? (
        <section className="flex flex-col gap-2 rounded-lg border border-amber-500/60 p-3 text-sm">
          <h2 className="font-medium">{t.planning.schedule.relocate.title}</h2>
          <p>{(strayCount === 1 ? t.planning.schedule.relocate.help : t.planning.schedule.relocate.helpMany).replace("{n}", String(strayCount))}</p>
          <form action={relocateFieldMatchesAction}>
            <input type="hidden" name="tournamentId" value={id} />
            <Button type="submit">{t.planning.schedule.relocate.button}</Button>
          </form>
        </section>
      ) : null}
      {query.saved === "1" ? <FlashToast text={t.planning.schedule.saved} /> : null}

      <div className="flex flex-col gap-2">
        <p className="text-sm text-muted-foreground">{t.planning.schedule.help}</p>
        <div className="flex flex-wrap gap-2">
          {hasStarted ? (
            // the tournament is under way: the matches played stay as they are, only what remains is laid out again
            <form action={regenerateRemainingAction} className="flex flex-col gap-1">
              <input type="hidden" name="tournamentId" value={id} />
              <div><Button type="submit">{t.planning.schedule.regenerateRemaining.button}</Button></div>
              <p className="max-w-xl text-xs text-muted-foreground">{t.planning.schedule.regenerateRemaining.help}</p>
            </form>
          ) : (
            <>
              <form action={generateScheduleAction}>
                <input type="hidden" name="tournamentId" value={id} />
                <Button type="submit">{hasMatches ? t.planning.schedule.regenerate : t.planning.schedule.generate}</Button>
              </form>
              {hasMatches ? (
                <form action={clearScheduleAction}>
                  <input type="hidden" name="tournamentId" value={id} />
                  <Button type="submit" variant="outline">{t.planning.schedule.clear}</Button>
                </form>
              ) : null}
            </>
          )}
        </div>
      </div>

      {conflicts.length > 0 ? (
        <section role="alert" className="rounded-lg border border-destructive/50 p-3 text-sm">
          <h2 className="mb-2 font-medium text-destructive">{t.planning.schedule.conflictsTitle}</h2>
          <ul className="list-disc pl-5">{conflicts.map((c, i) => <li key={i}>{describe(c)}</li>)}</ul>
        </section>
      ) : null}

      {!hasMatches ? (
        <p className="text-sm text-muted-foreground">{t.planning.schedule.none}</p>
      ) : (
        <SortableSchedule
          version={matches.map((m) => `${m.id}:${m.field_id ?? ""}:${m.starts_at}:${m.status}`).join(",")}
          tournamentId={id}
          reorder={reorderSchedule}
          labels={t.planning.schedule.reorder}
          items={matches.map((m) => {
            const cancelled = m.status === "cancelled";
            const frozen = isStartedMatch(m.status); // in progress or finished: nothing can change any more
            const a = teamName.get(m.team_a) ?? "?";
            const b = teamName.get(m.team_b) ?? "?";
            return {
              id: m.id,
              movable: m.status === "scheduled",
              summary: `${a} / ${b}`,
              content: (
                <div
                  id={`match-${m.id}`}
                  className={`flex scroll-mt-24 overflow-hidden rounded-xl border bg-card shadow-sm ${cancelled ? "opacity-60" : ""} ${m.status === "in_progress" ? "border-court ring-1 ring-court" : ""}`}
                >
                  {/* the time, like a scoreboard: start big, then the end (an ESTIMATE until the match is finished), the date on top */}
                  <div
                    className={`flex w-28 shrink-0 flex-col items-center justify-center gap-0.5 px-2 py-3 text-center ${
                      m.status === "in_progress" ? "bg-court text-white" : m.status === "scheduled" ? "bg-navy text-white" : "bg-muted text-muted-foreground"
                    }`}
                  >
                    <span className="text-[11px] font-semibold uppercase tracking-wide opacity-80">{formatShortDate(m.starts_at, locale)}</span>
                    <span className="font-display text-3xl font-bold leading-none tabular-nums">{formatTime(m.starts_at, locale)}</span>
                    <span className="font-display text-lg font-semibold leading-none tabular-nums opacity-90">→ {formatTime(m.status === "done" ? (m.finished_at ?? m.ends_at) : m.ends_at, locale)}</span>
                    {!cancelled ? (
                      <span className="text-[10px] font-medium uppercase tracking-wide opacity-75">
                        {m.status === "done" ? (m.finished_at ? t.planning.schedule.endLabel.finished : t.planning.schedule.endLabel.plain) : t.planning.schedule.endLabel.estimated}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-2 p-3">
                  <div className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-bold">{fields.find((f) => f.id === m.field_id)?.name ?? t.planning.schedule.noField}</span>
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${m.pool_id ? (poolColors.get(m.pool_id) ?? poolColor(null)).chip : poolColor(null).chip}`}>{m.pool_id ? poolName.get(m.pool_id) : t.tournament.unassigned}</span>
                      {frozen ? (
                        <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${m.status === "in_progress" ? "bg-court text-white" : "bg-muted text-muted-foreground"}`}>{t.tournament.matchStatus[m.status]}</span>
                      ) : null}
                      {matchDelayMinutes(toDomainMatch(m)) > 0 ? (
                        // one tag, tied to the declared delay: it disappears when the delay is cancelled
                        <span className="rounded-full bg-amber-500 px-2.5 py-0.5 text-xs font-bold text-white">{t.planning.schedule.delay.late} +{matchDelayMinutes(toDomainMatch(m))} min</span>
                      ) : null}
                      {!cancelled ? (
                        <Link href={`/organizer/${id}/scores#match-${m.id}`} className="ml-auto rounded-full border px-2.5 py-0.5 text-xs font-semibold underline-offset-4 hover:bg-muted hover:underline">
                          {m.status === "done" ? t.planning.schedule.scoreLink.view : t.planning.schedule.scoreLink.enter} →
                        </Link>
                      ) : null}
                    </div>
                    <p className={`font-display text-xl font-semibold leading-tight ${cancelled ? "line-through" : ""}`}>
                      {a} <span className="font-sans text-sm font-normal text-muted-foreground">vs</span> {b}
                    </p>
                  </div>
                  {m.status === "done" ? (
                    // a finished match is history: its field, start and end are already in the header line; only the result is added
                    <div className="flex flex-col gap-1 text-sm">
                      {(() => {
                        const r = resultOf.get(m.id);
                        if (!r || r.score_a === null || r.score_b === null) return null;
                        const sets = Array.isArray(r.set_scores) ? (r.set_scores as [number, number][]) : [];
                        return (
                          <>
                            <p className="font-medium">
                              <span className="font-normal text-muted-foreground">{t.planning.schedule.result} :</span> {a} <span className="tabular-nums">{r.score_a} – {r.score_b}</span> {b}
                            </p>
                            {sets.length > 0 ? <p className="text-xs tabular-nums text-muted-foreground">{sets.map(([x, y]) => `${x}-${y}`).join(" · ")}</p> : null}
                            {r.forfeit_team_id ? (
                              <p className="text-xs font-semibold text-destructive">{t.planning.schedule.forfeitOf.replace("{team}", r.forfeit_team_id === m.team_a ? a : b)}</p>
                            ) : null}
                          </>
                        );
                      })()}
                    </div>
                  ) : null}
                  {canStartHere && m.status === "scheduled" && canStartMatch(domainMatches, m.id) ? (
                    // the next match of its field, the previous one is finished: it can be started right here
                    <form action={saveResultAction}>
                      <input type="hidden" name="tournamentId" value={id} />
                      <input type="hidden" name="matchId" value={m.id} />
                      <input type="hidden" name="from" value="schedule" />
                      <Button type="submit" name="intent" value="start" size="sm">{t.planning.schedule.startMatch}</Button>
                    </form>
                  ) : null}
                  {m.status === "in_progress" ? (
                    <form action={delayMatchAction} className="flex flex-wrap items-end gap-2" title={t.planning.schedule.delay.help}>
                      <input type="hidden" name="tournamentId" value={id} />
                      <input type="hidden" name="matchId" value={m.id} />
                      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                        {t.planning.schedule.delay.label}
                        <input type="number" name="minutes" min={1} max={1440} step={1} defaultValue={10} required className={`${inputClass} w-20`} />
                      </label>
                      <Button type="submit" size="sm" variant="outline">{t.planning.schedule.delay.button}</Button>
                    </form>
                  ) : null}
                  {m.status === "in_progress" && matchDelayMinutes(toDomainMatch(m)) > 0 ? (
                    <form action={cancelDelayAction}>
                      <input type="hidden" name="tournamentId" value={id} />
                      <input type="hidden" name="matchId" value={m.id} />
                      <Button type="submit" size="sm" variant="outline">{t.planning.schedule.delay.cancel}</Button>
                    </form>
                  ) : null}
                  {m.status !== "done" ? (
                  <form action={setMatchCancelledAction}>
                    <input type="hidden" name="tournamentId" value={id} />
                    <input type="hidden" name="matchId" value={m.id} />
                    <input type="hidden" name="cancel" value={cancelled ? "false" : "true"} />
                    <Button type="submit" size="sm" variant="ghost" disabled={frozen}>{cancelled ? t.planning.schedule.reinstate : t.planning.schedule.cancelMatch}</Button>
                  </form>
                  ) : null}
                  </div>
                </div>
              ),
            };
          })}
        />
      )}
    </>
  );
}
