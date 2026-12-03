import type { MatchStatus } from "./types";

// Standings of a pool, from the finished matches. Pure and sport-agnostic: the points per result and the order of
// the tie-breakers come from the sport's rules (disciplines.default_rules.standings), nothing is hard-coded per sport.
//
// - only matches that are `done`, with both scores filled in, between two teams of the pool are counted;
// - the stored score is "what the sport counts": goals or points ("score" sports), or sets won ("sets" sports);
// - tie-breakers are applied in the order given; one that the sport cannot compute (e.g. "point_difference" when only
//   sets are stored) is ignored; teams that are still equal after all of them share the same rank (`tied`).

export type ScoreKind = "score" | "sets";
export type StandingsRules = { win: number; draw: number; loss: number; tiebreakers: readonly string[] };
export type StandingsMatch = { teamA: string; teamB: string; scoreA: number | null; scoreB: number | null; status: MatchStatus };

export type StandingRow = {
  teamId: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  scoreFor: number;
  scoreAgainst: number;
  difference: number;
  points: number;
  rank: number; // 1 = first; equal teams share a rank (1, 2, 2, 4)
  tied: boolean; // still equal to another team after every tie-breaker
};

// what each kind of sport can compute from the stored score
const SUPPORTED: Record<ScoreKind, readonly string[]> = {
  score: ["head_to_head", "goal_difference", "point_difference", "goals_for", "points_for"],
  sets: ["head_to_head", "set_difference", "sets_for"],
};
const DIFFERENCE_KEYS = new Set(["goal_difference", "point_difference", "set_difference"]);
const FOR_KEYS = new Set(["goals_for", "points_for", "sets_for"]);

export function supportedTiebreakers(kind: ScoreKind, requested: readonly string[]): string[] {
  return requested.filter((key) => SUPPORTED[kind].includes(key));
}

type Tally = Omit<StandingRow, "rank" | "tied">;

function tally(teamIds: readonly string[], matches: readonly StandingsMatch[], rules: StandingsRules): Map<string, Tally> {
  const rows = new Map<string, Tally>(
    teamIds.map((teamId) => [teamId, { teamId, played: 0, wins: 0, draws: 0, losses: 0, scoreFor: 0, scoreAgainst: 0, difference: 0, points: 0 }]),
  );
  for (const m of matches) {
    const a = rows.get(m.teamA);
    const b = rows.get(m.teamB);
    if (!a || !b || m.status !== "done" || m.scoreA === null || m.scoreB === null) continue;
    a.played++; b.played++;
    a.scoreFor += m.scoreA; a.scoreAgainst += m.scoreB;
    b.scoreFor += m.scoreB; b.scoreAgainst += m.scoreA;
    if (m.scoreA > m.scoreB) { a.wins++; b.losses++; a.points += rules.win; b.points += rules.loss; }
    else if (m.scoreA < m.scoreB) { b.wins++; a.losses++; b.points += rules.win; a.points += rules.loss; }
    else { a.draws++; b.draws++; a.points += rules.draw; b.points += rules.draw; }
  }
  for (const row of rows.values()) row.difference = row.scoreFor - row.scoreAgainst;
  return rows;
}

// splits a group of equal teams by a criterion (higher is better); keeps the order of the groups, best first
function split(group: string[], value: (teamId: string) => number): string[][] {
  const levels = [...new Set(group.map(value))].sort((x, y) => y - x);
  return levels.map((level) => group.filter((teamId) => value(teamId) === level));
}

export function computeStandings(
  teamIds: readonly string[],
  matches: readonly StandingsMatch[],
  rules: StandingsRules,
  kind: ScoreKind,
  nameOf: (teamId: string) => string = (teamId) => teamId,
): StandingRow[] {
  const unique = [...new Set(teamIds)];
  const rows = tally(unique, matches, rules);
  const criteria = supportedTiebreakers(kind, rules.tiebreakers);

  // head to head: the points the tied teams took against each other only
  const headToHead = (group: readonly string[]) => {
    const inGroup = new Set(group);
    const mini = tally(group, matches.filter((m) => inGroup.has(m.teamA) && inGroup.has(m.teamB)), rules);
    return (teamId: string) => mini.get(teamId)!.points;
  };

  function resolve(group: string[], from: number): string[][] {
    if (group.length < 2) return [group];
    for (let c = from; c < criteria.length; c++) {
      const key = criteria[c];
      const value =
        key === "head_to_head" ? headToHead(group)
        : DIFFERENCE_KEYS.has(key) ? (teamId: string) => rows.get(teamId)!.difference
        : FOR_KEYS.has(key) ? (teamId: string) => rows.get(teamId)!.scoreFor
        : null;
      if (!value) continue;
      const parts = split(group, value);
      if (parts.length > 1) return parts.flatMap((part) => resolve(part, c + 1));
    }
    return [group]; // nothing separates them: a shared rank
  }

  const ordered: string[][] = split(unique, (teamId) => rows.get(teamId)!.points).flatMap((group) => resolve(group, 0));
  const result: StandingRow[] = [];
  let ahead = 0;
  for (const group of ordered) {
    const sorted = [...group].sort((x, y) => nameOf(x).localeCompare(nameOf(y)) || x.localeCompare(y)); // stable display order
    for (const teamId of sorted) result.push({ ...rows.get(teamId)!, rank: ahead + 1, tied: group.length > 1 });
    ahead += group.length;
  }
  return result;
}
