import "server-only";
import { assignPools, missingTeamCount, placeholderNames, buildLaterRounds, detectConflicts, effectivePoolCount, effectiveRounds, generateSchedule, isStartedMatch, MAX_POOLS, poolLetter, resolveRules, roundPoolName, type Rules } from "@/domain";
import { loadPlanning } from "@/lib/organizer/load";

// Shared by the Pools / Schedule screens and by "apply the chosen format": one implementation of
// "(re)create the pools" and "(re)generate the schedule". Failures are returned as keys (the callers redirect).
// Same rules as before the refactoring: no write happens before the checks that can refuse the operation.

export type PlanningFailure = "matchesExist" | "locked" | "rulesInvalid" | "noFields" | "noPools" | "nothingToPlan" | "conflict" | "needMigration" | "roundsInfeasible" | "generic";

// The matches and pools of every round after the first (their teams are still unknown: each carries where it comes from),
// as the rows the database functions replace_plan / apply_format take. null when a round cannot be played.
function laterRoundsPlan(rules: Rules, poolSizes: number[], firstRoundEnd: Date, fieldIds: string[], poolPrefix: string) {
  const rounds = effectiveRounds(rules.rounds, rules.pool_count);
  if (rounds.length < 2) return { pools: [] as { tour: number; name: string }[], matches: [] as Record<string, unknown>[], multiRound: false };
  const built = buildLaterRounds({ rounds, firstRoundPoolSizes: poolSizes, firstRoundEnd, fieldIds, matchMinutes: rules.match_duration_minutes, breakMinutes: rules.break_minutes });
  if (!built) return null;
  return {
    multiRound: true,
    pools: built.pools.map((p) => ({ tour: p.tour, name: roundPoolName(poolPrefix, poolLetter(p.index), p.tour) })),
    matches: built.matches.map((m) => ({
      tour: m.tour, stage: m.stage, later_pool: m.laterPool, bracket: m.bracket, round_no: m.round, slot: m.slot,
      field_id: m.fieldId, source_a: m.sourceA, source_b: m.sourceB, starts_at: m.startsAt.toISOString(), ends_at: m.endsAt.toISOString(),
    })),
  };
}


// (Re)creates the pools and spreads the accepted teams (registration order).
// `poolCount` overrides rules.pool_count (used to cap the count by the accepted teams).
export async function rebuildPools(tournamentId: string, poolPrefix: string, options: { poolCount?: number; fill?: { teamPrefix: string } } = {}): Promise<PlanningFailure | null> {
  const { supabase, tournament, teams, matches } = await loadPlanning(tournamentId);
  if (!tournament) return "generic";
  if (matches.length > 0) return "matchesExist";

  const raw = options.poolCount ?? (tournament.rules as Record<string, unknown> | null)?.pool_count;
  const poolCount = typeof raw === "number" && Number.isInteger(raw) && raw >= 1 && raw <= MAX_POOLS ? raw : 1;
  const real = teams.filter((team) => team.status === "accepted" && !team.is_placeholder);
  // empty teams of a previous plan go away; new ones complete the real teams up to the wanted number of teams
  if (teams.some((team) => team.is_placeholder)) {
    const gone = await supabase.from("teams").delete().eq("tournament_id", tournamentId).eq("is_placeholder", true);
    if (gone.error) return "generic";
  }
  const missing = options.fill ? missingTeamCount(tournament.capacity, real.length) : 0;
  let created_ids: string[] = [];
  if (missing > 0) {
    const names = placeholderNames(missing, real.length, options.fill!.teamPrefix, real.map((team) => team.name));
    const inserted = await supabase
      .from("teams")
      .insert(names.map((name) => ({ tournament_id: tournamentId, name, contact_email: "vide@placeholder.invalid", status: "accepted", is_placeholder: true })))
      .select("id");
    if (inserted.error) return inserted.error.code === "42703" || inserted.error.code === "PGRST204" ? "needMigration" : "generic";
    created_ids = (inserted.data ?? []).map((row) => row.id as string);
  }
  const accepted = [...real.map((team) => team.id), ...created_ids];

  // old pools go away (teams.pool_id is set to null by the foreign key), then new ones are created
  const removed = await supabase.from("pools").delete().eq("tournament_id", tournamentId);
  if (removed.error) return "generic";

  const created = await supabase
    .from("pools")
    .insert(Array.from({ length: poolCount }, (_, i) => ({ tournament_id: tournamentId, name: `${poolPrefix} ${poolLetter(i)}`, position: i + 1 })))
    .select("id, position")
    .order("position");
  if (created.error || !created.data) return "generic";

  // pool and position (= order in the pool) of every accepted team, in ONE transaction
  const split = assignPools(accepted, poolCount);
  const items = split.flatMap((teamIds, index) => teamIds.map((teamId, position) => ({ team_id: teamId, pool_id: created.data[index].id, position })));
  if (items.length > 0) {
    const { error } = await supabase.rpc("save_teams_layout", { p_tournament_id: tournamentId, p_items: items });
    if (error) {
      // transitional: the database may not have migration 0009 yet (function missing): assign the pools only
      const missing = error.code === "PGRST202" || error.code === "42883" || /save_teams_layout/.test(error.message);
      if (!missing) return "generic";
      for (const [index, teamIds] of split.entries()) {
        if (teamIds.length === 0) continue;
        const legacy = await supabase.from("teams").update({ pool_id: created.data[index].id }).in("id", teamIds).eq("tournament_id", tournamentId);
        if (legacy.error) return "generic";
      }
    }
  }
  return null;
}

// (Re)generates the whole schedule from the current pools, fields and rules.
export async function rebuildSchedule(tournamentId: string, poolPrefix = "Poule"): Promise<PlanningFailure | null> {
  const { supabase, tournament, pools, teams, fields, matches } = await loadPlanning(tournamentId);
  if (!tournament) return "generic";
  if (matches.some((m) => isStartedMatch(m.status))) return "locked";

  let rules;
  try {
    rules = resolveRules(tournament.disciplineRules, tournament.rules);
  } catch {
    return "rulesInvalid";
  }

  const fieldIds = fields.filter((f) => f.is_available).map((f) => f.id);
  if (fieldIds.length === 0) return "noFields";
  if (pools.length === 0) return "noPools";

  const accepted = teams.filter((team) => team.status === "accepted");
  const planPools = pools
    .map((p) => ({ poolId: p.id, teamIds: accepted.filter((team) => team.pool_id === p.id).map((team) => team.id) }))
    .filter((p) => p.teamIds.length >= 2);
  if (planPools.length === 0) return "nothingToPlan";

  const planned = generateSchedule({ pools: planPools, fieldIds, startsAt: new Date(tournament.startsAt), rules });

  // deterministic re-check of the result before anything is written
  const asMatches = planned.map((p, i) => ({ ...p, id: `new-${i}`, status: "scheduled" as const }));
  if (detectConflicts(asMatches).length > 0) return "conflict";

  // ONE transaction (migration 0021): the old matches are deleted and the new ones inserted together, all or nothing
  const rows = planned.map((p) => ({
    pool_id: p.poolId, field_id: p.fieldId, team_a: p.teamA, team_b: p.teamB,
    starts_at: p.startsAt.toISOString(), ends_at: p.endsAt.toISOString(),
  }));

  // several rounds: the WHOLE planning is generated at once (migration 0025), the later rounds with teams still unknown
  const later = laterRoundsPlan(rules, pools.map((p) => accepted.filter((team) => team.pool_id === p.id).length), new Date(Math.max(...planned.map((p) => p.endsAt.getTime()))), fieldIds, poolPrefix);
  if (!later) return "roundsInfeasible";
  if (later.multiRound) {
    const plan = await supabase.rpc("replace_plan", {
      p_tournament_id: tournamentId,
      p_matches: [...rows.map((r) => ({ ...r, tour: 1, stage: "pool" })), ...later.matches],
      p_later_pools: later.pools,
    });
    if (!plan.error) return null;
    if (plan.error.message.includes("matches_started")) return "locked";
    if (plan.error.message.includes("team_overlap") || plan.error.code === "23P01") return "conflict";
    if (plan.error.code === "PGRST202" || plan.error.code === "42883") return "needMigration";
    return "generic";
  }
  const replaced = await supabase.rpc("replace_schedule", { p_tournament_id: tournamentId, p_items: rows });
  if (!replaced.error) return null;
  if (replaced.error.message.includes("matches_started")) return "locked";
  if (replaced.error.message.includes("team_overlap") || replaced.error.code === "23P01") return "conflict";
  // transitional: before migration 0021 the function does not exist (PGRST202 / 42883): the former two-step write
  if (replaced.error.code !== "PGRST202" && replaced.error.code !== "42883") return "generic";
  const removed = await supabase.from("matches").delete().eq("tournament_id", tournamentId);
  if (removed.error) return "generic";
  const inserted = await supabase.from("matches").insert(rows.map((r) => ({ tournament_id: tournamentId, ...r })));
  if (inserted.error) return "generic";
  return null;
}

// Everything "apply the chosen format" must verify BEFORE it deletes anything.
export type ApplyCheck =
  | { ok: true; poolCount: number; hasExisting: boolean; existingPools: number; existingMatches: number }
  | { ok: false; failure: PlanningFailure };

// `fillMissing`: plan for the wanted number of teams (the capacity), the missing ones being empty teams
export async function checkApplyFormat(tournamentId: string, fillMissing = false): Promise<ApplyCheck> {
  const { tournament, pools, teams, fields, matches } = await loadPlanning(tournamentId);
  if (!tournament) return { ok: false, failure: "generic" };
  if (matches.some((m) => isStartedMatch(m.status))) return { ok: false, failure: "locked" };
  let rules;
  try {
    rules = resolveRules(tournament.disciplineRules, tournament.rules);
  } catch {
    return { ok: false, failure: "rulesInvalid" };
  }
  if (!fields.some((f) => f.is_available)) return { ok: false, failure: "noFields" };
  const real = teams.filter((team) => team.status === "accepted" && !team.is_placeholder).length;
  const accepted = real + (fillMissing ? missingTeamCount(tournament.capacity, real) : 0);
  const poolCount = effectivePoolCount(rules.pool_count, accepted);
  if (poolCount === null) return { ok: false, failure: "nothingToPlan" };
  return { ok: true, poolCount, hasExisting: pools.length > 0 || matches.length > 0, existingPools: pools.length, existingMatches: matches.length };
}

// "Apply the chosen format" in ONE transaction (migration 0022): the pools, the teams in them and the schedule are
// computed here, in memory, then written together by apply_format(): all or nothing. Every check that can refuse the
// operation runs BEFORE the write. `poolCount` comes from checkApplyFormat (capped by the accepted teams).
export async function applyFormatPlan(tournamentId: string, poolPrefix: string, poolCount: number, fill: { teamPrefix: string } | null = null): Promise<PlanningFailure | null> {
  const { tournament, teams, fields, matches } = await loadPlanning(tournamentId);
  if (!tournament) return "generic";
  if (matches.some((m) => isStartedMatch(m.status))) return "locked";
  let rules;
  try {
    rules = resolveRules(tournament.disciplineRules, tournament.rules);
  } catch {
    return "rulesInvalid";
  }
  const fieldIds = fields.filter((f) => f.is_available).map((f) => f.id);
  if (fieldIds.length === 0) return "noFields";

  const real = teams.filter((team) => team.status === "accepted" && !team.is_placeholder);
  // empty teams complete the real ones up to the wanted number of teams (they are created together with the plan)
  const missing = fill ? missingTeamCount(tournament.capacity, real.length) : 0;
  const newTeams = placeholderNames(missing, real.length, fill?.teamPrefix ?? "", teams.filter((team) => !team.is_placeholder).map((team) => team.name)).map((name) => ({ id: crypto.randomUUID(), name }));
  const accepted = [...real.map((team) => team.id), ...newTeams.map((team) => team.id)];
  const split = assignPools(accepted, poolCount); // registration order, spread over the pools
  const planPools = split.map((teamIds, index) => ({ poolId: String(index), teamIds })).filter((p) => p.teamIds.length >= 2);
  if (planPools.length === 0) return "nothingToPlan";

  const planned = generateSchedule({ pools: planPools, fieldIds, startsAt: new Date(tournament.startsAt), rules });
  if (detectConflicts(planned.map((p, i) => ({ ...p, id: `new-${i}`, status: "scheduled" as const }))).length > 0) return "conflict";

  const pools = split.map((teamIds, index) => ({ name: `${poolPrefix} ${poolLetter(index)}`, team_ids: teamIds }));
  const rows: Record<string, unknown>[] = planned.map((p) => ({
    pool_index: Number(p.poolId), field_id: p.fieldId, team_a: p.teamA, team_b: p.teamB,
    starts_at: p.startsAt.toISOString(), ends_at: p.endsAt.toISOString(),
  }));
  // several rounds: the later rounds are planned too, with teams still unknown (migration 0025)
  const later = laterRoundsPlan(rules, split.map((teamIds) => teamIds.length), new Date(Math.max(...planned.map((p) => p.endsAt.getTime()))), fieldIds, poolPrefix);
  if (!later) return "roundsInfeasible";
  if (later.multiRound) rows.push(...later.matches.map((m) => ({ ...m, tour: m.tour })));
  const { supabase } = await loadPlanning(tournamentId);
  const applied = await supabase.rpc("apply_format", { p_tournament_id: tournamentId, p_pools: pools, p_matches: rows, ...(later.multiRound ? { p_later_pools: later.pools } : {}), ...(newTeams.length > 0 ? { p_new_teams: newTeams } : {}) });
  if (!applied.error) return null;
  if (applied.error.message.includes("matches_started")) return "locked";
  if (applied.error.message.includes("team_overlap") || applied.error.code === "23P01") return "conflict";
  if (applied.error.code !== "PGRST202" && applied.error.code !== "42883") return "generic";
  if (later.multiRound || newTeams.length > 0) return "needMigration"; // the later rounds (0025) and the empty teams (0026) need the new function: nothing was changed

  // transitional: before migration 0022 the function does not exist: the former chain of writes
  const removed = await supabase.from("matches").delete().eq("tournament_id", tournamentId);
  if (removed.error) return "generic";
  const poolsFailure = await rebuildPools(tournamentId, poolPrefix, { poolCount });
  if (poolsFailure) return poolsFailure;
  return rebuildSchedule(tournamentId);
}
