import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadTournamentExtras } from "@/lib/tournaments/endsAt";
import { resolveRules } from "@/domain/rules";
import { scoringProfile } from "@/domain/sportDefinition";
import { sourceSchema, type Source } from "@/domain/plan";
import { effectiveRounds, type EffectiveRound } from "@/domain/rounds";
import { buildLaterRounds } from "@/domain/plan";
import { matchDelayMinutes } from "@/domain/types";
import type { ScoreKind, SetScore, StandingsRules } from "@/domain/standings";
import { createClient } from "@/lib/supabase/server";

const parseSource = (value: unknown): Source | null => {
  const parsed = sourceSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
};

// A match of a later round as the plan will create it (used before the planning is generated): where its teams come from.
export type ProjectedMatch = { tour: number; stage: "pool" | "knockout"; laterPool: number | null; bracket: number | null; round: number | null; slot: number | null; sourceA: Source; sourceB: Source };

export type PublicTournament = {
  id: string;
  slug: string;
  name: string;
  startsAt: string;
  endsAt: string | null; // desired end, when the organizer gave one
  showOverallRanking: boolean; // the organizer wants an overall ranking of the whole tournament
  venue: string | null;
  status: "draft" | "open" | "running" | "done";
  discipline: string;
  pools: { id: string; name: string; tour: number; teams: { id: string; name: string }[] }[];
  unassignedTeams: { id: string; name: string }[];
  fields: { id: string; name: string }[];
  // how the standings are computed for this tournament (the sport's rules, completed by the tournament); null if unreadable
  standings: { rules: StandingsRules; kind: ScoreKind; trackSetPoints: boolean; overallRanking: string[] } | null;
  // the rounds (tours): the plan and what the rounds after the first will look like (teams known only by where they come from),
  // then the frozen seeds of the brackets that exist (migration 0024)
  rounds: { plan: EffectiveRound[]; projected: ProjectedMatch[] };
  matches: {
    id: string;
    poolId: string | null;
    tour: number; // the round of the tournament (1 = first)
    stage: "pool" | "knockout";
    bracket: number | null; // knockout only: 1 = main bracket, 2 = consolation
    roundNo: number | null; // knockout only: 0 = first round of the bracket
    slot: number | null; // knockout only: position of the match in its round
    fieldName: string | null;
    teamA: string; // "" while the team is not known yet (a match of a later round): see sourceA
    teamB: string;
    teamAId: string | null;
    teamBId: string | null;
    sourceA: Source | null; // where the team will come from, while it is not known
    sourceB: Source | null;
    startsAt: string;
    endsAt: string;
    status: "scheduled" | "in_progress" | "done" | "cancelled";
    scoreA: number | null;
    scoreB: number | null;
    sets: SetScore[] | null; // points of each set (sets sports that record them)
    forfeitTeamId: string | null; // the team that forfeited this match, if any
    delayMinutes: number; // how late the match is (0 = not delayed)
    finishedAt: string | null; // real finishing moment, when known
  }[];
};

// Reads only what Row Level Security exposes publicly (works for anonymous visitors).
// Teams come from the public_teams view: no e-mail, no manager.
export async function getPublicTournament(slug: string, client?: SupabaseClient): Promise<PublicTournament | null> {
  const supabase = client ?? (await createClient());

  const { data: t } = await supabase
    .from("tournaments")
    .select("id, slug, name, starts_at, venue, status, rules, disciplines(name, default_rules)")
    .eq("slug", slug)
    .maybeSingle();
  if (!t) return null;

  const matchColumns = "id, pool_id, field_id, team_a, team_b, starts_at, ends_at, status, score_a, score_b";
  type MatchRow = {
    id: string; pool_id: string | null; field_id: string | null; team_a: string | null; team_b: string | null; starts_at: string; ends_at: string;
    status: PublicTournament["matches"][number]["status"]; score_a: number | null; score_b: number | null; set_scores?: unknown; forfeit_team_id?: string | null;
    planned_starts_at?: string | null; planned_ends_at?: string | null; finished_at?: string | null;
    stage?: "pool" | "knockout"; bracket?: number | null; round_no?: number | null; slot?: number | null; tour?: number;
    source_a?: unknown; source_b?: unknown;
  };
  const loadMatches = async (columns: string) => {
    const r = await supabase.from("matches").select(columns).eq("tournament_id", t.id).order("starts_at").order("field_id");
    return { data: (r.data as unknown as MatchRow[] | null) ?? [], error: r.error };
  };
  const [pools, teams, fields, matchesWithSets] = await Promise.all([
    supabase.from("pools").select("id, name, position, tour").eq("tournament_id", t.id).order("position"),
    supabase.from("public_teams").select("id, name, pool_id").eq("tournament_id", t.id).order("name"),
    supabase.from("fields").select("id, name").eq("tournament_id", t.id).order("name"),
    loadMatches(`${matchColumns}, set_scores, forfeit_team_id, planned_starts_at, planned_ends_at, finished_at, stage, bracket, round_no, slot, tour, source_a, source_b`),
  ]);
  // transitional: before migration 0024 pools have no round
  let poolRows = (pools.error?.code === "42703"
    ? (await supabase.from("pools").select("id, name, position").eq("tournament_id", t.id).order("position")).data
    : pools.data) as { id: string; name: string; position: number; tour?: number }[] | null;
  poolRows = poolRows ?? [];
  // transitional: before migration 0012 the column does not exist (42703): read without it
  // (set_scores = 0012, forfeit_team_id = 0014: each may be missing, so fall back step by step)
  let matches = matchesWithSets;
  if (matches.error?.code === "42703") matches = await loadMatches(`${matchColumns}, set_scores, forfeit_team_id, planned_starts_at, planned_ends_at, finished_at, stage, bracket, round_no, slot, tour`); // before 0025
  if (matches.error?.code === "42703") matches = await loadMatches(`${matchColumns}, set_scores, forfeit_team_id, planned_starts_at, planned_ends_at, finished_at, stage, bracket, round_no, slot`); // before 0024
  if (matches.error?.code === "42703") matches = await loadMatches(`${matchColumns}, set_scores, forfeit_team_id, planned_starts_at, planned_ends_at, finished_at`); // before 0023
  if (matches.error?.code === "42703") matches = await loadMatches(`${matchColumns}, set_scores, forfeit_team_id`); // before 0017
  if (matches.error?.code === "42703") matches = await loadMatches(`${matchColumns}, set_scores`);
  if (matches.error?.code === "42703") matches = await loadMatches(matchColumns);

  const teamRows = teams.data ?? [];
  const teamName = new Map(teamRows.map((x) => [x.id as string, x.name as string]));
  const fieldName = new Map((fields.data ?? []).map((x) => [x.id as string, x.name as string]));
  const discipline = Array.isArray(t.disciplines) ? t.disciplines[0] : t.disciplines;

  let rounds: PublicTournament["rounds"] = { plan: [], projected: [] };
  let standings: PublicTournament["standings"] = null;
  try {
    const rules = resolveRules(discipline?.default_rules, t.rules);
    const profile = scoringProfile(rules);
    const plan = effectiveRounds(rules.rounds, rules.pool_count);
    // the later rounds as the plan will create them (their teams known only by where they come from)
    const firstPools = poolRows.filter((p) => (p.tour ?? 1) === 1);
    const built = plan.length > 1
      ? buildLaterRounds({
          rounds: plan, firstRoundPoolSizes: firstPools.map((p) => teamRows.filter((x) => x.pool_id === p.id).length),
          firstRoundEnd: new Date(0), fieldIds: ["f"], matchMinutes: rules.match_duration_minutes, breakMinutes: rules.break_minutes,
        })
      : null;
    rounds = {
      plan,
      projected: (built?.matches ?? []).map((m) => ({ tour: m.tour, stage: m.stage, laterPool: m.laterPool, bracket: m.bracket, round: m.round, slot: m.slot, sourceA: m.sourceA, sourceB: m.sourceB })),
    };
    standings = {
      rules: {
        win: rules.standings.win,
        draw: rules.standings.draw,
        loss: rules.standings.loss,
        tiebreakers: rules.standings.tiebreakers,
        headToHead: rules.standings.head_to_head,
      },
      kind: profile.kind,
      trackSetPoints: profile.trackSetPoints,
      overallRanking: rules.standings.overall_ranking,
    };
  } catch {
    // incomplete rules: no standings (the schedule and the teams are still shown)
  }

  return {
    id: t.id,
    slug: t.slug,
    name: t.name,
    startsAt: t.starts_at,
    ...(await loadTournamentExtras(supabase, t.id)),
    venue: t.venue,
    status: t.status,
    discipline: discipline?.name ?? "",
    pools: poolRows.map((p) => ({
      id: p.id,
      name: p.name,
      tour: p.tour ?? 1,
      // round 1: the teams placed in the pool; later rounds: the teams that play in it
      teams: (p.tour ?? 1) === 1
        ? teamRows.filter((x) => x.pool_id === p.id).map((x) => ({ id: x.id, name: x.name }))
        : [...new Set(matches.data.filter((m) => m.pool_id === p.id).flatMap((m) => [m.team_a, m.team_b]).filter((id): id is string => !!id))].map((id) => ({ id, name: teamName.get(id) ?? "?" })),
    })),
    unassignedTeams: teamRows.filter((x) => !x.pool_id).map((x) => ({ id: x.id, name: x.name })),
    fields: fields.data ?? [],
    standings,
    rounds,
    matches: matches.data.map((m) => ({
      id: m.id,
      poolId: m.pool_id,
      tour: m.tour ?? 1,
      stage: m.stage ?? "pool",
      bracket: m.bracket ?? null,
      roundNo: m.round_no ?? null,
      slot: m.slot ?? null,
      fieldName: m.field_id ? (fieldName.get(m.field_id) ?? null) : null,
      teamA: m.team_a ? (teamName.get(m.team_a) ?? "?") : "",
      teamB: m.team_b ? (teamName.get(m.team_b) ?? "?") : "",
      teamAId: m.team_a,
      teamBId: m.team_b,
      sourceA: parseSource(m.source_a),
      sourceB: parseSource(m.source_b),
      startsAt: m.starts_at,
      endsAt: m.ends_at,
      status: m.status,
      scoreA: m.score_a,
      scoreB: m.score_b,
      sets: Array.isArray(m.set_scores) ? (m.set_scores as SetScore[]) : null,
      forfeitTeamId: m.forfeit_team_id ?? null,
      delayMinutes: matchDelayMinutes({
        status: m.status, startsAt: new Date(m.starts_at), endsAt: new Date(m.ends_at),
        plannedStartsAt: m.planned_starts_at ? new Date(m.planned_starts_at) : null,
        plannedEndsAt: m.planned_ends_at ? new Date(m.planned_ends_at) : null,
      }),
      finishedAt: m.finished_at ?? null,
    })),
  };
}

export type PublicTournamentSummary = {
  slug: string;
  name: string;
  startsAt: string;
  venue: string | null;
  status: string;
  sport: string;
  matchesTotal: number; // matches that are not cancelled
  matchesDone: number;
  teamsCount: number;
};

// Public, non-draft tournaments only (RLS: is_public), soonest first.
export async function listPublicTournaments(client?: SupabaseClient): Promise<PublicTournamentSummary[]> {
  const supabase = client ?? (await createClient());
  const { data } = await supabase
    .from("tournaments")
    .select("id, slug, name, starts_at, venue, status, disciplines(name)")
    .eq("is_public", true)
    .neq("status", "draft") // drafts are never shown on the public side, even to their organizer or an admin
    .order("starts_at");
  const rows = data ?? [];
  const ids = rows.map((t) => t.id as string);
  const [matches, teams] = ids.length
    ? await Promise.all([
        supabase.from("matches").select("tournament_id, status").in("tournament_id", ids),
        supabase.from("public_teams").select("tournament_id").in("tournament_id", ids),
      ])
    : [{ data: [] }, { data: [] }];
  const total = new Map<string, number>();
  const done = new Map<string, number>();
  for (const m of (matches.data ?? []) as { tournament_id: string; status: string }[]) {
    if (m.status === "cancelled") continue;
    total.set(m.tournament_id, (total.get(m.tournament_id) ?? 0) + 1);
    if (m.status === "done") done.set(m.tournament_id, (done.get(m.tournament_id) ?? 0) + 1);
  }
  const teamCount = new Map<string, number>();
  for (const x of (teams.data ?? []) as { tournament_id: string }[]) teamCount.set(x.tournament_id, (teamCount.get(x.tournament_id) ?? 0) + 1);

  return rows.map((t) => {
    const discipline = Array.isArray(t.disciplines) ? t.disciplines[0] : t.disciplines;
    return {
      slug: t.slug, name: t.name, startsAt: t.starts_at, venue: t.venue, status: t.status,
      sport: discipline?.name ?? "",
      matchesTotal: total.get(t.id as string) ?? 0,
      matchesDone: done.get(t.id as string) ?? 0,
      teamsCount: teamCount.get(t.id as string) ?? 0,
    };
  });
}
