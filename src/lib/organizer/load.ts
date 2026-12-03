import "server-only";
import type { Match } from "@/domain";
import { createClient } from "@/lib/supabase/server";

export type PlanningContext = Awaited<ReturnType<typeof loadPlanning>>;

type MatchRow = {
  id: string; pool_id: string | null; field_id: string | null; team_a: string; team_b: string;
  starts_at: string; ends_at: string; status: Match["status"];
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
});

// One read of everything the planning screens need. Runs as the logged-in user (RLS applies).
export async function loadPlanning(tournamentId: string) {
  const supabase = await createClient();
  const [tournament, pools, teams, fields, matches] = await Promise.all([
    supabase.from("tournaments").select("id, name, slug, starts_at, rules, disciplines(default_rules)").eq("id", tournamentId).maybeSingle(),
    supabase.from("pools").select("id, name, position").eq("tournament_id", tournamentId).order("position"),
    supabase.from("teams").select("id, name, pool_id, status, created_at").eq("tournament_id", tournamentId).order("created_at"),
    supabase.from("fields").select("id, name, is_available").eq("tournament_id", tournamentId).order("name"),
    supabase.from("matches").select("id, pool_id, field_id, team_a, team_b, starts_at, ends_at, status").eq("tournament_id", tournamentId).order("starts_at").order("field_id"),
  ]);

  const discipline = Array.isArray(tournament.data?.disciplines) ? tournament.data?.disciplines[0] : tournament.data?.disciplines;
  return {
    supabase,
    tournament: tournament.data
      ? { id: tournament.data.id as string, name: tournament.data.name as string, slug: tournament.data.slug as string,
          startsAt: tournament.data.starts_at as string, rules: tournament.data.rules as unknown,
          disciplineRules: (discipline?.default_rules ?? {}) as unknown }
      : null,
    pools: (pools.data ?? []) as { id: string; name: string; position: number }[],
    teams: (teams.data ?? []) as { id: string; name: string; pool_id: string | null; status: string; created_at: string }[],
    fields: (fields.data ?? []) as { id: string; name: string; is_available: boolean }[],
    matches: (matches.data ?? []) as MatchRow[],
  };
}
