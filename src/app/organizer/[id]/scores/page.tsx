import { TournamentStatusBadge } from "@/components/tournament/status-badge";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { entryConfig, maxSets, resolveRules, type EntryConfig } from "@/domain";
import { poolColor, poolColorMap } from "@/lib/poolColors";
import { OrganizerNav } from "@/components/organizer/organizer-nav";
import { Button } from "@/components/ui/button";
import { requireTournamentRole } from "@/lib/auth/guards";
import { formatShortDate, formatTime } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { loadPlanning } from "@/lib/organizer/load";
import { saveResultAction } from "./actions";

export default function ScoresPage({ params, searchParams }: PageProps<"/organizer/[id]/scores">) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6">
      <Suspense fallback={null}>
        <Content params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const numberInput = "h-11 w-16 rounded-lg border bg-background px-2 text-center font-display text-2xl font-bold tabular-nums";

type ScoreRow = { id: string; score_a: number | null; score_b: number | null; set_scores?: unknown; forfeit_team_id?: string | null };

async function Content({ params, searchParams }: { params: PageProps<"/organizer/[id]/scores">["params"]; searchParams: PageProps<"/organizer/[id]/scores">["searchParams"] }) {
  const { t, locale } = await getI18n();
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();
  await requireTournamentRole(id, "organizer");
  const query = await searchParams;
  const s = t.planning.scores;

  const { supabase, tournament, pools, teams, fields, matches } = await loadPlanning(id);
  if (!tournament) notFound();
  const { data: statusRow } = await supabase.from("tournaments").select("status").eq("id", id).maybeSingle();
  const isDraft = statusRow?.status === "draft";

  // scores (and set details when migration 0012 is applied)
  let scoreRows: ScoreRow[] = [];
  // (set_scores = migration 0012, forfeit_team_id = 0014: each may be missing, fall back step by step)
  type ReadResult = { data: unknown[] | null; error: { code?: string } | null };
  let read: ReadResult = await supabase.from("matches").select("id, score_a, score_b, set_scores, forfeit_team_id").eq("tournament_id", id);
  if (read.error?.code === "42703") read = await supabase.from("matches").select("id, score_a, score_b, set_scores").eq("tournament_id", id);
  if (read.error?.code === "42703") read = await supabase.from("matches").select("id, score_a, score_b").eq("tournament_id", id);
  if (read.error) throw new Error(`scores: reading matches failed (${read.error.code})`);
  scoreRows = (read.data ?? []) as ScoreRow[];
  const scoreOf = new Map(scoreRows.map((r) => [r.id, r]));

  let cfg: EntryConfig | null = null;
  try {
    cfg = entryConfig(resolveRules(tournament.disciplineRules, tournament.rules));
  } catch {
    cfg = null;
  }

  const errorKey = (Object.keys(s.errors) as (keyof typeof s.errors)[]).find((k) => k === query.error);
  const teamName = new Map(teams.map((x) => [x.id, x.name]));
  const fieldName = new Map(fields.map((x) => [x.id, x.name]));
  const poolName = new Map(pools.map((x) => [x.id, x.name]));
  const poolColors = poolColorMap(pools.map((x) => x.id));
  const order = { in_progress: 0, scheduled: 1, done: 2, cancelled: 3 } as const;
  const sorted = [...matches].sort((a, b) => order[a.status] - order[b.status] || a.starts_at.localeCompare(b.starts_at));

  return (
    <>
      <OrganizerNav id={id} current="scores" />
      <header>
        <h1 className="text-xl font-semibold">{s.title}</h1>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">{tournament.name} <TournamentStatusBadge tournamentId={id} /></p>
        <p className="mt-2 text-sm text-muted-foreground">{s.intro}</p>
      </header>
      {isDraft ? <p role="status" className="rounded-lg border p-3 text-sm">{s.draftNote}</p> : null}
      {matches.length === 0 ? <p className="text-sm text-muted-foreground">{s.noMatches}</p> : null}

      <ul className="flex flex-col gap-3">
        {sorted.map((m) => {
          const row = scoreOf.get(m.id);
          const sets = Array.isArray(row?.set_scores) ? (row!.set_scores as [number, number][]) : [];
          const tracked = cfg?.kind === "sets" && cfg.trackSetPoints;
          const here = query.m === m.id || query.saved === m.id;
          const nameA = teamName.get(m.team_a) ?? "?";
          const nameB = teamName.get(m.team_b) ?? "?";
          return (
            <li
              key={m.id}
              id={`match-${m.id}`}
              className={`flex scroll-mt-24 overflow-hidden rounded-xl border bg-card shadow-sm ${m.status === "in_progress" ? "border-court ring-1 ring-court" : ""} ${m.status === "cancelled" ? "opacity-60" : ""}`}
            >
              {/* same time panel as the schedule cards: orange live, navy to play, grey finished */}
              <div
                className={`flex w-24 shrink-0 flex-col items-center justify-center gap-0.5 px-2 py-3 text-center ${
                  m.status === "in_progress" ? "bg-court text-white" : m.status === "scheduled" ? "bg-navy text-white" : "bg-muted text-muted-foreground"
                }`}
              >
                <span className="text-[11px] font-semibold uppercase tracking-wide opacity-80">{formatShortDate(m.starts_at, locale)}</span>
                <span className="font-display text-3xl font-bold leading-none tabular-nums">{formatTime(m.starts_at, locale)}</span>
                <span className="font-display text-lg font-semibold leading-none tabular-nums opacity-90">→ {formatTime(m.ends_at, locale)}</span>
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-3 p-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {m.field_id ? <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-bold">{fieldName.get(m.field_id) ?? ""}</span> : null}
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${m.pool_id ? (poolColors.get(m.pool_id) ?? poolColor(null)).chip : poolColor(null).chip}`}>{m.pool_id ? poolName.get(m.pool_id) : t.tournament.unassigned}</span>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${m.status === "in_progress" ? "bg-court text-white" : m.status === "scheduled" ? "border text-muted-foreground" : "bg-muted text-muted-foreground"}`}>{s.status[m.status]}</span>
              </div>
              {here && errorKey ? <p role="alert" className="text-sm text-destructive">{s.errors[errorKey]}</p> : null}
              {here && query.saved === m.id ? <p role="status" className="text-sm">{s.saved}</p> : null}

              {row?.forfeit_team_id ? (
                <div className="flex flex-col gap-1">
                  <p className="font-display text-xl font-semibold">{nameA} <span className="tabular-nums">{row.score_a} – {row.score_b}</span> {nameB}</p>
                  <p className="text-xs font-semibold text-destructive">{s.forfeitOf.replace("{team}", row.forfeit_team_id === m.team_a ? nameA : nameB)}</p>
                </div>
              ) : m.status === "cancelled" ? (
                <p className="text-sm">{nameA} – {nameB}</p>
              ) : !cfg || isDraft ? (
                <p className="text-sm">{nameA} – {nameB}</p>
              ) : (
                <form action={saveResultAction} className="flex flex-col gap-3">
                  <input type="hidden" name="tournamentId" value={id} />
                  <input type="hidden" name="matchId" value={m.id} />
                  {m.status === "scheduled" ? (
                    <>
                      <p className="font-display text-xl font-semibold">{nameA} <span className="font-sans text-sm font-normal text-muted-foreground">vs</span> {nameB}</p>
                      <div><Button type="submit" name="intent" value="start">{s.start}</Button></div>
                    </>
                  ) : (
                    <>
                      {tracked ? (
                        <div className="flex flex-col gap-2">
                          <div className="grid grid-cols-[1fr_auto_auto] items-center gap-x-2 gap-y-1 text-sm">
                            <span className="font-medium">{nameA}</span>
                            <span className="col-span-2 font-medium">{nameB}</span>
                          </div>
                          {Array.from({ length: maxSets(cfg) }, (_, i) => (
                            <label key={i} className="flex items-center gap-2 text-sm">
                              <span className="w-20 text-muted-foreground">{s.setN.replace("{n}", String(i + 1))}</span>
                              <input name={`set${i + 1}a`} type="number" min={0} inputMode="numeric" defaultValue={sets[i]?.[0] ?? ""} aria-label={`${s.setN.replace("{n}", String(i + 1))} ${nameA}`} className={numberInput} />
                              <span>–</span>
                              <input name={`set${i + 1}b`} type="number" min={0} inputMode="numeric" defaultValue={sets[i]?.[1] ?? ""} aria-label={`${s.setN.replace("{n}", String(i + 1))} ${nameB}`} className={numberInput} />
                            </label>
                          ))}
                          <p className="text-xs text-muted-foreground">{s.setsHelp}</p>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center gap-2 text-sm">
                            <span className="min-w-0 flex-1 break-words font-display text-xl font-semibold leading-tight">{nameA}</span>
                            <input name="scoreA" type="number" min={0} inputMode="numeric" defaultValue={row?.score_a ?? ""} aria-label={`${s.scoreOf} ${nameA}`} className={numberInput} />
                            <span>–</span>
                            <input name="scoreB" type="number" min={0} inputMode="numeric" defaultValue={row?.score_b ?? ""} aria-label={`${s.scoreOf} ${nameB}`} className={numberInput} />
                            <span className="min-w-0 flex-1 break-words text-right font-display text-xl font-semibold leading-tight">{nameB}</span>
                          </div>
                          {cfg.kind === "sets" ? <p className="text-xs text-muted-foreground">{s.setsWonHelp}</p> : null}
                        </div>
                      )}
                      <div className="flex flex-wrap gap-2">
                        {m.status === "in_progress" ? <Button type="submit" name="intent" value="live" variant="outline">{s.saveLive}</Button> : null}
                        <Button type="submit" name="intent" value="finish" variant={m.status === "done" ? "outline" : "default"}>
                          {m.status === "done" ? s.correct : s.finish}
                        </Button>
                      </div>
                    </>
                  )}
                </form>
              )}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
