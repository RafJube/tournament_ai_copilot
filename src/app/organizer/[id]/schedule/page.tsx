import { loadEndsAt } from "@/lib/tournaments/endsAt";
import { TournamentStatusBadge } from "@/components/tournament/status-badge";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { detectConflicts, isStartedMatch, type Conflict } from "@/domain";
import { OrganizerNav } from "@/components/organizer/organizer-nav";
import { Button } from "@/components/ui/button";
import { requireTournamentRole } from "@/lib/auth/guards";
import { formatTime } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { loadPlanning, toDomainMatch } from "@/lib/organizer/load";
import { FormatSummary } from "@/components/organizer/format-summary";
import { FormatSyncNotice } from "@/components/organizer/format-sync";
import { toVenueDateTimeInput } from "@/lib/time";
import { SortableSchedule } from "@/components/organizer/sortable-schedule";
import { clearScheduleAction, generateScheduleAction, relocateFieldMatchesAction, reorderSchedule, setMatchCancelledAction, updateMatchAction } from "./actions";

export default function SchedulePage({ params, searchParams }: PageProps<"/organizer/[id]/schedule">) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6">
      <Suspense fallback={null}>
        <Content params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const selectClass = "h-8 rounded-md border bg-background px-2 text-sm";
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

      {errorKey ? (
        <p role="alert" className="rounded-lg border border-destructive/50 p-3 text-sm text-destructive">{t.planning.errors[errorKey]}</p>
      ) : null}
      {Number.isInteger(relocated) && relocated > 0 ? (
        <p role="status" className="rounded-lg border p-3 text-sm">{(relocated === 1 ? t.planning.schedule.relocate.done : t.planning.schedule.relocate.doneMany).replace("{n}", String(relocated))}</p>
      ) : null}
      {overDesiredEnd && endsAt && lastEnd ? (
        <p role="status" className="rounded-lg border border-amber-500/60 p-3 text-sm">
          {t.planning.schedule.endWarning.replace("{end}", formatTime(lastEnd, locale)).replace("{wished}", formatTime(endsAt, locale))}
        </p>
      ) : null}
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
      {query.saved === "1" ? <p role="status" className="rounded-lg border p-3 text-sm">{t.planning.schedule.saved}</p> : null}

      <div className="flex flex-col gap-2">
        <p className="text-sm text-muted-foreground">{t.planning.schedule.help}</p>
        <div className="flex flex-wrap gap-2">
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
                <div className={`flex flex-col gap-2 rounded-lg border p-3 ${cancelled ? "opacity-60" : ""}`}>
                  <div>
                    <p className="text-xs text-muted-foreground">
                      {formatTime(m.starts_at, locale)} · {fields.find((f) => f.id === m.field_id)?.name ?? t.planning.schedule.noField} · {m.pool_id ? poolName.get(m.pool_id) : t.tournament.unassigned}
                      {frozen ? <span className="ml-2 rounded-full border px-2 py-0.5 font-medium text-foreground">{t.tournament.matchStatus[m.status]}</span> : null}
                    </p>
                    <p className={`font-medium ${cancelled ? "line-through" : ""}`}>
                      {a} <span className="text-muted-foreground">vs</span> {b}
                    </p>
                  </div>
                  <form action={updateMatchAction} className="flex flex-wrap items-end gap-2">
                    <input type="hidden" name="tournamentId" value={id} />
                    <input type="hidden" name="matchId" value={m.id} />
                    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                      {t.planning.schedule.field}
                      <select name="fieldId" defaultValue={m.field_id ?? ""} disabled={frozen} className={selectClass}>
                        <option value="">{t.planning.schedule.noField}</option>
                        {fields.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                      {t.planning.schedule.start}
                      <input type="datetime-local" name="start" required defaultValue={toVenueDateTimeInput(m.starts_at)} disabled={frozen} className={inputClass} />
                    </label>
                    <Button type="submit" size="sm" variant="outline" disabled={frozen}>{t.planning.schedule.save}</Button>
                  </form>
                  <form action={setMatchCancelledAction}>
                    <input type="hidden" name="tournamentId" value={id} />
                    <input type="hidden" name="matchId" value={m.id} />
                    <input type="hidden" name="cancel" value={cancelled ? "false" : "true"} />
                    <Button type="submit" size="sm" variant="ghost" disabled={frozen}>{cancelled ? t.planning.schedule.reinstate : t.planning.schedule.cancelMatch}</Button>
                  </form>
                </div>
              ),
            };
          })}
        />
      )}
    </>
  );
}
