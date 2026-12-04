import "server-only";
import { computeDependencies, sourceKey, sourceSchema, type Match, type Source } from "@/domain";
import { createClient } from "@/lib/supabase/server";

export type PlanningContext = Awaited<ReturnType<typeof loadPlanning>>;

type MatchRow = {
  id: string; pool_id: string | null; field_id: string | null; team_a: string | null; team_b: string | null;
  starts_at: string; ends_at: string; status: Match["status"];
  // migration 0017: original slot of a delayed match, real finishing moment
  planned_starts_at?: string | null; planned_ends_at?: string | null; finished_at?: string | null;
  forfeit_team_id?: string | null; // migration 0014
  // migration 0023 (final phase): a knockout match belongs to a bracket (1 main, 2 consolation), a round and a slot, never to a pool
  stage?: "pool" | "knockout"; bracket?: number | null; round_no?: number | null; slot?: number | null;
  tour?: number; // migration 0024: the round of the tournament (1 = first)
  // migration 0025: a match of a later round has no team until the pools / matches it depends on are finished
  source_a?: unknown; source_b?: unknown;
  // the matches whose result this one needs (computed from its sources, see withDependencies)
  depends_on?: string[];
};

// A team that is not known yet is stood in for by where it will come from ("rank:1:0:2"): the same stand-in for the same
// source, so the engines still see that the same future team cannot play two matches at once.
export const parseSource = (value: unknown): Source | null => {
  const parsed = sourceSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
};
const teamOrSource = (team: string | null, source: unknown, id: string, side: string): string => {
  if (team) return team;
  const s = parseSource(source);
  return s ? `ref:${sourceKey(s)}` : `ref:${id}:${side}`;
};

export const toDomainMatch = (row: MatchRow): Match => ({
  id: row.id,
  poolId: row.pool_id,
  fieldId: row.field_id,
  teamA: teamOrSource(row.team_a, row.source_a, row.id, "a"),
  teamB: teamOrSource(row.team_b, row.source_b, row.id, "b"),
  startsAt: new Date(row.starts_at),
  endsAt: new Date(row.ends_at),
  status: row.status,
  plannedStartsAt: row.planned_starts_at ? new Date(row.planned_starts_at) : null,
  plannedEndsAt: row.planned_ends_at ? new Date(row.planned_ends_at) : null,
  forfeited: Boolean(row.forfeit_team_id),
  after: row.depends_on && row.depends_on.length > 0 ? row.depends_on : undefined,
});

// A match of a later round waits for the matches its teams come from: see computeDependencies (the order of the rounds first).
function withDependencies(rows: MatchRow[]): MatchRow[] {
  const deps = computeDependencies(rows.map((row) => ({
    id: row.id, tour: row.tour ?? 1, stage: row.stage ?? "pool", bracket: row.bracket ?? null, round: row.round_no ?? null, slot: row.slot ?? null,
    sources: [row.source_a, row.source_b].map(parseSource).filter((x): x is Source => x !== null),
  })));
  return rows.map((row) => (deps.has(row.id) ? { ...row, depends_on: deps.get(row.id) } : row));
}

const TEAM_COLUMNS = "id, name, pool_id, pool_position, status, created_at, is_placeholder";
const TEAM_COLUMNS_BEFORE_0026 = "id, name, pool_id, pool_position, status, created_at";
const TEAM_COLUMNS_BEFORE_0009 = "id, name, pool_id, status, created_at";
const UNDEFINED_COLUMN = "42703"; // PostgreSQL: undefined_column (migration 0009 not applied yet)

// One read of everything the planning screens need. Runs as the logged-in user (RLS applies).
// A failed read THROWS: showing an empty list instead would let the next action (e.g. "create the pools")
// act on data that looks empty and delete real work. The only tolerated failure is the transitional one
// where the database does not have `teams.pool_position` yet: teams are read without it.
export async function loadPlanning(tournamentId: string) {
  const supabase = await createClient();
  const MATCH_COLUMNS = "id, pool_id, field_id, team_a, team_b, starts_at, ends_at, status";
  const readMatches = (columns: string) => supabase.from("matches").select(columns).eq("tournament_id", tournamentId).order("starts_at").order("field_id");
  const [tournament, pools, firstTeams, fields, firstMatches] = await Promise.all([
    supabase.from("tournaments").select("id, name, slug, starts_at, rules, capacity, disciplines(name, default_rules)").eq("id", tournamentId).maybeSingle(),
    supabase.from("pools").select("id, name, position, tour").eq("tournament_id", tournamentId).order("position"),
    supabase.from("teams").select(TEAM_COLUMNS).eq("tournament_id", tournamentId).order("pool_position", { ascending: true, nullsFirst: false }).order("created_at"),
    supabase.from("fields").select("id, name, is_available").eq("tournament_id", tournamentId).order("name"),
    readMatches(`${MATCH_COLUMNS}, planned_starts_at, planned_ends_at, finished_at, forfeit_team_id, stage, bracket, round_no, slot, tour, source_a, source_b`),
  ]);
  // transitional: before migration 0017 these columns do not exist
  let matches = firstMatches as unknown as { data: MatchRow[] | null; error: { code?: string; message: string } | null };
  if (matches.error?.code === UNDEFINED_COLUMN) matches = (await readMatches(`${MATCH_COLUMNS}, planned_starts_at, planned_ends_at, finished_at, forfeit_team_id, stage, bracket, round_no, slot, tour`)) as unknown as typeof matches; // before 0025
  if (matches.error?.code === UNDEFINED_COLUMN) matches = (await readMatches(`${MATCH_COLUMNS}, planned_starts_at, planned_ends_at, finished_at, forfeit_team_id, stage, bracket, round_no, slot`)) as unknown as typeof matches; // before 0024
  if (matches.error?.code === UNDEFINED_COLUMN) matches = (await readMatches(`${MATCH_COLUMNS}, planned_starts_at, planned_ends_at, finished_at, forfeit_team_id`)) as unknown as typeof matches; // before 0023
  if (matches.error?.code === UNDEFINED_COLUMN) matches = (await readMatches(`${MATCH_COLUMNS}, forfeit_team_id`)) as unknown as typeof matches; // before 0017
  if (matches.error?.code === UNDEFINED_COLUMN) matches = (await readMatches(MATCH_COLUMNS)) as unknown as typeof matches; // before 0014

  // transitional: before migration 0024 pools have no round
  let poolsRead = pools as unknown as { data: { id: string; name: string; position: number; tour?: number }[] | null; error: { code?: string; message: string } | null };
  if (poolsRead.error?.code === UNDEFINED_COLUMN) {
    poolsRead = (await supabase.from("pools").select("id, name, position").eq("tournament_id", tournamentId).order("position")) as unknown as typeof poolsRead;
  }

  let teams = firstTeams;
  if (teams.error?.code === UNDEFINED_COLUMN) {
    // before migration 0026 there is no empty team
    teams = (await supabase.from("teams").select(TEAM_COLUMNS_BEFORE_0026).eq("tournament_id", tournamentId).order("pool_position", { ascending: true, nullsFirst: false }).order("created_at")) as unknown as typeof teams;
  }
  if (teams.error?.code === UNDEFINED_COLUMN) {
    const legacy = await supabase.from("teams").select(TEAM_COLUMNS_BEFORE_0009).eq("tournament_id", tournamentId).order("created_at");
    teams = legacy as unknown as typeof teams;
  }
  for (const [name, result] of [["tournaments", tournament], ["pools", poolsRead], ["teams", teams], ["fields", fields], ["matches", matches]] as const) {
    if (result.error) throw new Error(`loadPlanning: reading ${name} failed (${result.error.code ?? "?"}: ${result.error.message})`);
  }

  const discipline = Array.isArray(tournament.data?.disciplines) ? tournament.data?.disciplines[0] : tournament.data?.disciplines;
  return {
    supabase,
    tournament: tournament.data
      ? { id: tournament.data.id as string, name: tournament.data.name as string, slug: tournament.data.slug as string,
          startsAt: tournament.data.starts_at as string, rules: tournament.data.rules as unknown,
          disciplineRules: (discipline?.default_rules ?? {}) as unknown,
          sportName: (discipline?.name ?? "") as string, capacity: (tournament.data.capacity ?? null) as number | null }
      : null,
    // the pools of the FIRST round (the ones the screens edit) and, apart, those of the later rounds
    pools: (poolsRead.data ?? []).filter((p) => (p.tour ?? 1) === 1) as { id: string; name: string; position: number }[],
    laterPools: (poolsRead.data ?? []).filter((p) => (p.tour ?? 1) > 1).map((p) => ({ id: p.id, name: p.name, position: p.position, tour: p.tour as number })),
    teams: (teams.data ?? []) as { id: string; name: string; pool_id: string | null; pool_position: number | null; status: string; created_at: string; is_placeholder?: boolean }[],
    fields: (fields.data ?? []) as { id: string; name: string; is_available: boolean }[],
    matches: withDependencies((matches.data ?? []) as MatchRow[]),
  };
}
