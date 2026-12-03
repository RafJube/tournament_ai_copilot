import "server-only";
import type { Match } from "@/domain";
import { createClient } from "@/lib/supabase/server";

export type PlanningContext = Awaited<ReturnType<typeof loadPlanning>>;

type MatchRow = {
  id: string; pool_id: string | null; field_id: string | null; team_a: string; team_b: string;
  starts_at: string; ends_at: string; status: Match["status"];
  // migration 0017: original slot of a delayed match, real finishing moment
  planned_starts_at?: string | null; planned_ends_at?: string | null; finished_at?: string | null;
  forfeit_team_id?: string | null; // migration 0014
};

export const toDomainMatch = (row: MatchRow): Match => ({
  id: row.id,
  poolId: row.pool_id,
  fieldId: row.field_id,
  teamA: row.team_a,
  teamB: row.team_b,
  startsAt: new Date(row.starts_at),
  endsAt: new Date(row.ends_at),
  status: row.status,
  plannedStartsAt: row.planned_starts_at ? new Date(row.planned_starts_at) : null,
  plannedEndsAt: row.planned_ends_at ? new Date(row.planned_ends_at) : null,
  forfeited: Boolean(row.forfeit_team_id),
});

const TEAM_COLUMNS = "id, name, pool_id, pool_position, status, created_at";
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
    supabase.from("pools").select("id, name, position").eq("tournament_id", tournamentId).order("position"),
    supabase.from("teams").select(TEAM_COLUMNS).eq("tournament_id", tournamentId).order("pool_position", { ascending: true, nullsFirst: false }).order("created_at"),
    supabase.from("fields").select("id, name, is_available").eq("tournament_id", tournamentId).order("name"),
    readMatches(`${MATCH_COLUMNS}, planned_starts_at, planned_ends_at, finished_at, forfeit_team_id`),
  ]);
  // transitional: before migration 0017 these columns do not exist
  let matches = firstMatches as unknown as { data: MatchRow[] | null; error: { code?: string; message: string } | null };
  if (matches.error?.code === UNDEFINED_COLUMN) matches = (await readMatches(`${MATCH_COLUMNS}, forfeit_team_id`)) as unknown as typeof matches; // before 0017
  if (matches.error?.code === UNDEFINED_COLUMN) matches = (await readMatches(MATCH_COLUMNS)) as unknown as typeof matches; // before 0014

  let teams = firstTeams;
  if (teams.error?.code === UNDEFINED_COLUMN) {
    const legacy = await supabase.from("teams").select(TEAM_COLUMNS_BEFORE_0009).eq("tournament_id", tournamentId).order("created_at");
    teams = legacy as unknown as typeof teams;
  }
  for (const [name, result] of [["tournaments", tournament], ["pools", pools], ["teams", teams], ["fields", fields], ["matches", matches]] as const) {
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
    pools: (pools.data ?? []) as { id: string; name: string; position: number }[],
    teams: (teams.data ?? []) as { id: string; name: string; pool_id: string | null; pool_position: number | null; status: string; created_at: string }[],
    fields: (fields.data ?? []) as { id: string; name: string; is_available: boolean }[],
    matches: (matches.data ?? []) as MatchRow[],
  };
}
