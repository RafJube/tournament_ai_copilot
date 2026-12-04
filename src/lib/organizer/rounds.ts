import "server-only";
import { computeReferenceUpdates, effectiveRounds, resolveRules, scoringProfile, type EffectiveRound } from "@/domain";
import { loadPlanning, parseSource, type PlanningContext } from "@/lib/organizer/load";

// Rounds after the first. The whole planning exists from the start (migration 0025): a match of a later round has no team until
// the pools or matches it depends on are finished. This module (1) summarises where each round stands, (2) fills the teams in.

export type TourStatus = {
  tour: number;
  setting: EffectiveRound;
  matchCount: number;
  doneCount: number;
  waitingForTeams: number; // matches whose teams are not all known yet
  complete: boolean;
};
export type RoundsOverview = { unknown: boolean; plan: EffectiveRound[]; tours: TourStatus[] };

export async function loadRoundsOverview(planning: PlanningContext): Promise<RoundsOverview> {
  const { tournament, matches } = planning;
  if (!tournament) return { unknown: false, plan: [], tours: [] };
  let plan: EffectiveRound[] = [];
  let unknown = false;
  try {
    const rules = resolveRules(tournament.disciplineRules, tournament.rules);
    plan = effectiveRounds(rules.rounds, rules.pool_count);
    unknown = rules.rounds.count === null;
  } catch {
    return { unknown: false, plan: [], tours: [] };
  }
  const tours = plan.slice(1).map((setting) => {
    const own = matches.filter((m) => (m.tour ?? 1) === setting.tour);
    const finished = (status: string) => status === "done" || status === "cancelled";
    return {
      tour: setting.tour,
      setting,
      matchCount: own.length,
      doneCount: own.filter((m) => finished(m.status)).length,
      waitingForTeams: own.filter((m) => m.status === "scheduled" && (m.team_a === null || m.team_b === null)).length,
      complete: own.length > 0 && own.every((m) => finished(m.status)),
    };
  });
  return { unknown, plan, tours };
}

type ScoreRow = { id: string; score_a: number | null; score_b: number | null; set_scores?: unknown; forfeit_team_id?: string | null };

// Fills in the teams of the matches that have not started yet, from the standings of the finished pools and the winners of the
// decided matches. Idempotent: it also takes a team back when a correction changed the standings. Returns the number of matches
// updated. Called after anything that can finish or settle a match (a score, a forfeit, a cancelled match).
export async function resolveReferences(tournamentId: string): Promise<number> {
  const planning = await loadPlanning(tournamentId);
  const { supabase, tournament, pools, laterPools, teams, matches } = planning;
  if (!tournament || !matches.some((m) => m.source_a || m.source_b)) return 0;
  let rules;
  try {
    rules = resolveRules(tournament.disciplineRules, tournament.rules);
  } catch {
    return 0;
  }

  const read = await supabase.from("matches").select("id, score_a, score_b, set_scores, forfeit_team_id").eq("tournament_id", tournamentId);
  if (read.error) throw new Error(`resolveReferences: reading scores failed (${read.error.code})`);
  const scores = new Map(((read.data ?? []) as ScoreRow[]).map((r) => [r.id, r]));

  const profile = scoringProfile(rules);
  const poolInputs = [
    ...pools.map((p) => ({ id: p.id, tour: 1, position: p.position, teamIds: teams.filter((x) => x.pool_id === p.id && x.status === "accepted").map((x) => x.id) as readonly string[] | null })),
    ...laterPools.map((p) => ({ id: p.id, tour: p.tour, position: p.position, teamIds: null as readonly string[] | null })),
  ];
  const updates = computeReferenceUpdates({
    pools: poolInputs,
    matches: matches.map((m) => {
      const r = scores.get(m.id);
      return {
        id: m.id, tour: m.tour ?? 1, stage: m.stage ?? "pool", poolId: m.pool_id, bracket: m.bracket ?? null, round: m.round_no ?? null, slot: m.slot ?? null,
        teamA: m.team_a, teamB: m.team_b, sourceA: parseSource(m.source_a), sourceB: parseSource(m.source_b), status: m.status,
        scoreA: r?.score_a ?? null, scoreB: r?.score_b ?? null,
        sets: Array.isArray(r?.set_scores) ? (r!.set_scores as [number, number][]) : null, forfeitBy: r?.forfeit_team_id ?? null,
      };
    }),
    rules: { win: rules.standings.win, draw: rules.standings.draw, loss: rules.standings.loss, tiebreakers: rules.standings.tiebreakers, headToHead: rules.standings.head_to_head },
    kind: profile.kind,
    trackSetPoints: profile.trackSetPoints,
    overallRanking: rules.standings.overall_ranking,
  }).map((u) => ({ match_id: u.matchId, team_a: u.teamA, team_b: u.teamB }));
  if (updates.length === 0) return 0;
  const { error } = await supabase.rpc("resolve_references", { p_tournament_id: tournamentId, p_updates: updates });
  if (error) throw new Error(`resolveReferences: ${error.code ?? "?"} ${error.message}`);
  return updates.length;
}

// Best effort after an action that already succeeded: a failure here must not turn that success into an error.
export async function resolveReferencesQuietly(tournamentId: string): Promise<void> {
  try {
    await resolveReferences(tournamentId);
  } catch (error) {
    console.error(error);
  }
}
