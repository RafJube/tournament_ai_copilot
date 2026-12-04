import { loadEndsAt } from "@/lib/tournaments/endsAt";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { canStartMatch, detectConflicts, entryConfig, isStartedMatch, matchDelayMinutes, resolveRules, type Conflict, type EntryConfig } from "@/domain";
import { poolColor, poolColorMap } from "@/lib/poolColors";
import { FlashToast } from "@/components/ui/flash-toast";
import { OrganizerNav } from "@/components/organizer/organizer-nav";
import { Button } from "@/components/ui/button";
import { requireTournamentRole } from "@/lib/auth/guards";
import { formatShortDate, formatTime } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { loadPlanning, parseSource, toDomainMatch } from "@/lib/organizer/load";
import { loadRoundsOverview } from "@/lib/organizer/rounds";
import { FinalsPanel } from "@/components/organizer/finals-panel";
import { makeKnockoutLabeler, makeSourceLabeler } from "@/lib/sourceLabel";
import { ChosenFormat } from "@/components/organizer/chosen-format";
import { ToursTabs } from "@/components/organizer/tours-tabs";
import { SortableSchedule } from "@/components/organizer/sortable-schedule";
import { ScoreForm } from "@/components/organizer/score-form";
import { saveResultAction } from "../scores/actions";
import { cancelDelayAction, clearScheduleAction, delayMatchAction, generateScheduleAction, regenerateRemainingAction, relocateFieldMatchesAction, reorderSchedule, setMatchCancelledAction } from "./actions";

export default function SchedulePage({ params, searchParams }: PageProps<"/organizer/[id]/schedule">) {
  return (
    <>
      <Suspense fallback={null}>
        <OrganizerNav params={params} current="schedule" />
      </Suspense>
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-6">
      <Suspense fallback={null}>
        <ChosenFormat params={params} />
      </Suspense>
      <Suspense fallback={null}>
        <Content params={params} searchParams={searchParams} />
      </Suspense>
      </main>
    </>
  );
}


async function Content({ params, searchParams }: { params: PageProps<"/organizer/[id]/schedule">["params"]; searchParams: PageProps<"/organizer/[id]/schedule">["searchParams"] }) {
  const { t, locale } = await getI18n();
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();
  await requireTournamentRole(id, "organizer");

  const query = await searchParams;
  // errors come from the planning actions (planning.errors) or from the score entry (scores.errors)
  const errorKey = (Object.keys(t.planning.errors) as (keyof typeof t.planning.errors)[]).find((k) => k === query.error);
  const errorMatchId = typeof query.m === "string" ? query.m : null; // the card whose entry failed shows its own message
  // only the score entry sends a match id along with its error (the planning actions' own messages stay as they are)
  const scoreErrorKey = errorMatchId ? (Object.keys(t.planning.scores.errors) as (keyof typeof t.planning.scores.errors)[]).find((k) => k === query.error) : undefined;
  const savedMatchId = typeof query.saved === "string" && query.saved !== "1" ? query.saved : null;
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
  let cfg: EntryConfig | null = null;
  try {
    cfg = entryConfig(resolveRules(tournament.disciplineRules, tournament.rules));
  } catch {
    cfg = null;
  }

  const teamName = new Map(teams.map((x) => [x.id, x.name]));
  const poolName = new Map(pools.map((x) => [x.id, x.name]));
  // a team not known yet is named by where it will come from ("2nd Poule A", "Winner of Semi-finals 1")
  const sourceLabel = makeSourceLabeler({
    pools: [...pools.map((p) => ({ name: p.name, tour: 1 })), ...planning.laterPools.map((p) => ({ name: p.name, tour: p.tour }))],
    knockoutRounds: matches.filter((m) => m.stage === "knockout" && m.bracket && m.round_no !== null && m.round_no !== undefined).map((m) => ({ tour: m.tour ?? 2, bracket: m.bracket as number, round: m.round_no as number, slot: (m.slot ?? 0) as number })),
    t, locale,
  });
  const nameOf = (teamId: string | null, source: unknown) => (teamId ? (teamName.get(teamId) ?? "?") : sourceLabel(parseSource(source)));
  const label = (matchId: string) => {
    const m = matches.find((x) => x.id === matchId);
    return m ? `${nameOf(m.team_a, m.source_a)} – ${nameOf(m.team_b, m.source_b)} (${formatTime(m.starts_at, locale)})` : matchId;
  };
  const unavailable = fields.filter((f) => !f.is_available).map((f) => f.id);
  const conflicts: Conflict[] = detectConflicts(matches.map(toDomainMatch), { unavailableFieldIds: unavailable });
  const describe = (c: Conflict) => {
    const ids = "matchIds" in c ? c.matchIds : [c.matchId];
    return `${t.planning.schedule.conflictTypes[c.type]} : ${ids.map(label).join(" / ")}`;
  };
  const { data: statusRow } = await planning.supabase.from("tournaments").select("status").eq("id", id).maybeSingle();
  const canStartHere = statusRow?.status === "open" || statusRow?.status === "running"; // not in a draft
  const canEnterScores = canStartHere; // scores are not entered in a draft
  const finals = await loadRoundsOverview(planning);
  // label of a knockout match: bracket and round ("Tableau principal · Quarts de finale")
  const knockoutRoundsList = matches.filter((m) => m.stage === "knockout" && m.bracket && m.round_no !== null && m.round_no !== undefined).map((m) => ({ tour: m.tour ?? 2, bracket: m.bracket as number, round: m.round_no as number, slot: m.slot as number }));
  const knockoutLabeler = makeKnockoutLabeler(knockoutRoundsList, t);
  const knockoutLabel = (m: { bracket?: number | null; round_no?: number | null; tour?: number }) =>
    m.bracket && m.round_no !== null && m.round_no !== undefined ? knockoutLabeler(m.tour ?? 2, m.bracket, m.round_no) : t.tournament.unassigned;
  const hasMatches = matches.length > 0;
  const setsOf = (matchId: string) => { const v = resultOf.get(matchId)?.set_scores; return Array.isArray(v) ? (v as [number, number][]) : []; };
  // the names are written once: in the score row when there is one, otherwise in the title
  const showsScoreRow = (matchId: string, status: string) =>
    cfg !== null && (status === "done" ? resultOf.get(matchId)?.score_a != null : status === "in_progress" && canEnterScores && !resultOf.get(matchId)?.forfeit_team_id);
  const poolColors = poolColorMap(pools.map((p) => p.id));
  const domainMatches = matches.map(toDomainMatch);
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

  // one card of the list (shared by every round tab)
  const toItem = (m: (typeof matches)[number]) => {
      const cancelled = m.status === "cancelled";
      const frozen = isStartedMatch(m.status); // in progress or finished: nothing can change any more
      const a = nameOf(m.team_a, m.source_a);
      const b = nameOf(m.team_b, m.source_b);
      const teamsKnown = m.team_a !== null && m.team_b !== null; // a match of a later round waits for its teams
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
              {errorMatchId === m.id && scoreErrorKey ? <p role="alert" className="text-sm text-destructive">{t.planning.scores.errors[scoreErrorKey]}</p> : null}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-bold">{fields.find((f) => f.id === m.field_id)?.name ?? t.planning.schedule.noField}</span>
                {m.stage === "knockout" ? (
                  <span className="rounded-full bg-navy px-2.5 py-0.5 text-xs font-bold text-white">{knockoutLabel(m)}</span>
                ) : (
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${m.pool_id ? (poolColors.get(m.pool_id) ?? poolColor(null)).chip : poolColor(null).chip}`}>{m.pool_id ? poolName.get(m.pool_id) : t.tournament.unassigned}</span>
                )}
                {frozen ? (
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${m.status === "in_progress" ? "bg-court text-white" : "bg-muted text-muted-foreground"}`}>{t.tournament.matchStatus[m.status]}</span>
                ) : null}
                {matchDelayMinutes(toDomainMatch(m)) > 0 ? (
                  // one tag, tied to the declared delay: it disappears when the delay is cancelled
                  <span className="rounded-full bg-amber-500 px-2.5 py-0.5 text-xs font-bold text-white">{t.planning.schedule.delay.late} +{matchDelayMinutes(toDomainMatch(m))} min</span>
                ) : null}
              </div>
              {showsScoreRow(m.id, m.status) ? null : (
                <p className={`font-display text-xl font-semibold leading-tight ${cancelled ? "line-through" : ""}`}>
                  {a} <span className="font-sans text-sm font-normal text-muted-foreground">vs</span> {b}
                </p>
              )}
            </div>
            {m.status === "done" && showsScoreRow(m.id, "done") ? (
              // a finished match: its result in the layout of the entry, editable only after "Corriger"
              <>
                <ScoreForm
                  tournamentId={id} matchId={m.id} nameA={a} nameB={b} cfg={cfg!} status="done"
                  scoreA={resultOf.get(m.id)?.score_a ?? null} scoreB={resultOf.get(m.id)?.score_b ?? null}
                  sets={setsOf(m.id)} labels={t.planning.scores}
                  locked={!canEnterScores || !!resultOf.get(m.id)?.forfeit_team_id}
                />
                {resultOf.get(m.id)?.forfeit_team_id ? (
                  <p className="text-xs font-semibold text-destructive">{t.planning.schedule.forfeitOf.replace("{team}", resultOf.get(m.id)!.forfeit_team_id === m.team_a ? a : b)}</p>
                ) : null}
              </>
            ) : null}
            {canStartHere && teamsKnown && m.status === "scheduled" && canStartMatch(domainMatches, m.id) ? (
              // the next match of its field, the previous one is finished: it can be started right here
              <form action={saveResultAction}>
                <input type="hidden" name="tournamentId" value={id} />
                <input type="hidden" name="matchId" value={m.id} />
                <Button type="submit" name="intent" value="start" size="sm">{t.planning.schedule.startMatch}</Button>
              </form>
            ) : null}
            {m.status === "in_progress" && showsScoreRow(m.id, "in_progress") ? (
              <ScoreForm
                tournamentId={id} matchId={m.id} nameA={a} nameB={b} cfg={cfg!} status="in_progress"
                scoreA={resultOf.get(m.id)?.score_a ?? null} scoreB={resultOf.get(m.id)?.score_b ?? null}
                sets={setsOf(m.id)} labels={t.planning.scores}
              />
            ) : null}
            {m.status === "in_progress" ? (
              // delay management: one discreet line (declare a delay, cancel it)
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t pt-2 text-xs text-muted-foreground">
                <form action={delayMatchAction} className="flex items-center gap-1.5" title={t.planning.schedule.delay.help}>
                  <input type="hidden" name="tournamentId" value={id} />
                  <input type="hidden" name="matchId" value={m.id} />
                  <label className="flex items-center gap-1.5">
                    {t.planning.schedule.delay.label}
                    <input type="number" name="minutes" min={1} max={1440} step={1} defaultValue={10} required className="h-6 w-14 rounded border bg-background px-1.5 text-xs" />
                  </label>
                  <button type="submit" className="rounded border px-2 py-0.5 font-medium hover:bg-muted hover:text-foreground">{t.planning.schedule.delay.button}</button>
                </form>
                {matchDelayMinutes(toDomainMatch(m)) > 0 ? (
                  <form action={cancelDelayAction}>
                    <input type="hidden" name="tournamentId" value={id} />
                    <input type="hidden" name="matchId" value={m.id} />
                    <button type="submit" className="underline-offset-4 hover:text-foreground hover:underline">{t.planning.schedule.delay.cancel}</button>
                  </form>
                ) : null}
              </div>
            ) : null}
            {m.status !== "done" && m.status !== "in_progress" ? (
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
  };

  // the rounds, one tab each (a single tab, shown without a bar, for a tournament played in one round)
  const tourNumbers = [...new Set(matches.map((m) => m.tour ?? 1))].sort((a, b) => a - b);
  // the tab shown first: the first round that is not over, otherwise the last
  const roundOver = (tour: number) => matches.filter((m) => (m.tour ?? 1) === tour).every((m) => m.status === "done" || m.status === "cancelled");
  const defaultTour = tourNumbers.find((tour) => !roundOver(tour)) ?? tourNumbers[tourNumbers.length - 1] ?? 1;

  return (
    <>
      <h2 className="font-display text-2xl font-bold">{t.planning.schedule.title}</h2>

      {errorKey && !scoreErrorKey ? <FlashToast kind="error" text={t.planning.errors[errorKey]} /> : null}
      {scoreErrorKey ? <FlashToast kind="error" text={t.planning.scores.errors[scoreErrorKey]} /> : null}
      {savedMatchId ? <FlashToast text={t.planning.scores.saved} /> : null}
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
      {query.finals === "1" ? <FlashToast text={t.planning.finals.generated} /> : null}
      <FinalsPanel tournamentId={id} overview={finals} />
      {query.saved === "1" ? <FlashToast text={t.planning.schedule.saved} /> : null}

      {statusRow?.status === "draft" && hasMatches ? <p role="status" className="rounded-lg border p-3 text-sm">{t.planning.scores.draftNote}</p> : null}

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
        <ToursTabs
          defaultKey={String(defaultTour)}
          tabs={tourNumbers.map((tour) => {
            const own = matches.filter((m) => (m.tour ?? 1) === tour);
            const setting = finals.plan[tour - 1];
            const label = tourNumbers.length > 1 ? t.planning.finals.roundTitle.replace("{n}", String(tour)) : "";
            return {
              key: String(tour),
              label,
              sub: tourNumbers.length > 1 && setting ? (setting.type === "pools" ? t.planning.finals.tourPools : t.planning.finals.tourKnockout) : "",
              count: `${own.filter((m) => m.status === "done" || m.status === "cancelled").length}/${own.length}`,
              content: (
                <SortableSchedule
                  version={own.map((m) => `${m.id}:${m.field_id ?? ""}:${m.starts_at}:${m.status}:${m.team_a ?? ""}:${m.team_b ?? ""}`).join(",")}
                  tournamentId={id}
                  reorder={reorderSchedule}
                  labels={t.planning.schedule.reorder}
                  items={own.map(toItem)}
                />
              ),
            };
          })}
        />
      )}
    </>
  );
}
