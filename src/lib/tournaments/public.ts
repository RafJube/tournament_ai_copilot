import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveRules } from "@/domain/rules";
import type { ScoreKind, StandingsRules } from "@/domain/standings";
import { createClient } from "@/lib/supabase/server";

export type PublicTournament = {
  id: string;
  slug: string;
  name: string;
  startsAt: string;
  venue: string | null;
  status: "draft" | "open" | "running" | "done";
  discipline: string;
  pools: { id: string; name: string; teams: { id: string; name: string }[] }[];
  unassignedTeams: { id: string; name: string }[];
  fields: { id: string; name: string }[];
  // how the standings are computed for this tournament (the sport's rules, completed by the tournament); null if unreadable
  standings: { rules: StandingsRules; kind: ScoreKind } | null;
  matches: {
    id: string;
    poolId: string | null;
    fieldName: string | null;
    teamA: string;
    teamB: string;
    teamAId: string;
    teamBId: string;
    startsAt: string;
    endsAt: string;
    status: "scheduled" | "in_progress" | "done" | "cancelled";
    scoreA: number | null;
    scoreB: number | null;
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

  const [pools, teams, fields, matches] = await Promise.all([
    supabase.from("pools").select("id, name, position").eq("tournament_id", t.id).order("position"),
    supabase.from("public_teams").select("id, name, pool_id").eq("tournament_id", t.id).order("name"),
    supabase.from("fields").select("id, name").eq("tournament_id", t.id).order("name"),
    supabase
      .from("matches")
      .select("id, pool_id, field_id, team_a, team_b, starts_at, ends_at, status, score_a, score_b")
      .eq("tournament_id", t.id)
      .order("starts_at")
      .order("field_id"),
  ]);

  const teamRows = teams.data ?? [];
  const teamName = new Map(teamRows.map((x) => [x.id as string, x.name as string]));
  const fieldName = new Map((fields.data ?? []).map((x) => [x.id as string, x.name as string]));
  const discipline = Array.isArray(t.disciplines) ? t.disciplines[0] : t.disciplines;

  let standings: PublicTournament["standings"] = null;
  try {
    const rules = resolveRules(discipline?.default_rules, t.rules);
    const scoring = rules.scoring as { type?: unknown } | undefined;
    standings = {
      rules: { win: rules.standings.win, draw: rules.standings.draw, loss: rules.standings.loss, tiebreakers: rules.standings.tiebreakers },
      kind: scoring?.type === "sets" ? "sets" : "score",
    };
  } catch {
    // incomplete rules: no standings (the schedule and the teams are still shown)
  }

  return {
    id: t.id,
    slug: t.slug,
    name: t.name,
    startsAt: t.starts_at,
    venue: t.venue,
    status: t.status,
    discipline: discipline?.name ?? "",
    pools: (pools.data ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      teams: teamRows.filter((x) => x.pool_id === p.id).map((x) => ({ id: x.id, name: x.name })),
    })),
    unassignedTeams: teamRows.filter((x) => !x.pool_id).map((x) => ({ id: x.id, name: x.name })),
    fields: fields.data ?? [],
    standings,
    matches: (matches.data ?? []).map((m) => ({
      id: m.id,
      poolId: m.pool_id,
      fieldName: m.field_id ? (fieldName.get(m.field_id) ?? null) : null,
      teamA: teamName.get(m.team_a) ?? "À déterminer",
      teamB: teamName.get(m.team_b) ?? "À déterminer",
      teamAId: m.team_a,
      teamBId: m.team_b,
      startsAt: m.starts_at,
      endsAt: m.ends_at,
      status: m.status,
      scoreA: m.score_a,
      scoreB: m.score_b,
    })),
  };
}

export type PublicTournamentSummary = {
  slug: string;
  name: string;
  startsAt: string;
  venue: string | null;
};

// Public tournaments only (RLS: is_public), soonest first.
export async function listPublicTournaments(client?: SupabaseClient): Promise<PublicTournamentSummary[]> {
  const supabase = client ?? (await createClient());
  const { data } = await supabase
    .from("tournaments")
    .select("slug, name, starts_at, venue")
    .eq("is_public", true)
    .order("starts_at");
  return (data ?? []).map((t) => ({ slug: t.slug, name: t.name, startsAt: t.starts_at, venue: t.venue }));
}
