import { isTiebreakerComputable, type ScoreKind, type ScoringProfile } from "./sportDefinition";
import type { MatchStatus } from "./types";

export type { ScoreKind } from "./sportDefinition";

// Standings of a pool, from the finished matches. Pure and sport-agnostic: the points per result, the order of the
// tie-breakers and what is recorded for a match all come from the sport's definition (see sportDefinition.ts).
//
// - only matches that are `done`, with both scores filled in, between two teams of the pool are counted;
// - the stored score is what the sport counts: goals or points ("score" sports) or sets won ("sets" sports);
// - a forfeited match (`forfeitBy`) counts as a played match lost by that team, with the sport's forfeit score;
// - a sets sport that also records the points of each set (`trackSetPoints`) can use point-based tie-breakers; if a
//   counted match has no set details, those tie-breakers are skipped for the whole pool rather than guessed;
// - a tie-breaker that cannot be computed is ignored; teams still equal after all of them share a rank (`tied`).

export type StandingsRules = {
  win: number;
  draw: number;
  loss: number;
  tiebreakers: readonly string[];
  headToHead?: "mini_table" | "points";
};
export type SetScore = readonly [number, number];
export type StandingsMatch = {
  teamA: string;
  teamB: string;
  scoreA: number | null;
  scoreB: number | null;
  status: MatchStatus;
  sets?: readonly SetScore[] | null; // points of each set, when the sport records them
  forfeitBy?: string | null; // team that forfeited this match: the result is a forfeit (no points inside the sets)
};
export type StandingsOptions = { trackSetPoints?: boolean };

export type StandingRow = {
  teamId: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  scoreFor: number;
  scoreAgainst: number;
  difference: number;
  // difference of the points scored INSIDE the matches: goals/points for a score sport, points of the sets for a sets
  // sport that records them; null when it cannot be known for this pool (set details missing)
  pointDifference: number | null;
  points: number;
  rank: number; // 1 = first; equal teams share a rank (1, 2, 2, 4)
  tied: boolean; // still equal to another team after every tie-breaker
};

export function supportedTiebreakers(kind: ScoreKind, requested: readonly string[], options: StandingsOptions = {}): string[] {
  const profile: ScoringProfile = { kind, trackSetPoints: kind === "sets" && options.trackSetPoints === true };
  return requested.filter((key) => isTiebreakerComputable(key, profile));
}

type Tally = {
  teamId: string; played: number; wins: number; draws: number; losses: number;
  scoreFor: number; scoreAgainst: number; pointsFor: number; pointsAgainst: number; points: number;
};

const validSets = (sets: StandingsMatch["sets"]): sets is readonly SetScore[] =>
  Array.isArray(sets) && sets.length > 0 && sets.every((s) => Array.isArray(s) && s.length === 2 && Number.isFinite(s[0]) && Number.isFinite(s[1]));

function tally(teamIds: readonly string[], matches: readonly StandingsMatch[], rules: StandingsRules, kind: ScoreKind) {
  const rows = new Map<string, Tally>(
    teamIds.map((teamId) => [teamId, { teamId, played: 0, wins: 0, draws: 0, losses: 0, scoreFor: 0, scoreAgainst: 0, pointsFor: 0, pointsAgainst: 0, points: 0 }]),
  );
  let setDetailsComplete = true;
  for (const m of matches) {
    const a = rows.get(m.teamA);
    const b = rows.get(m.teamB);
    if (!a || !b || m.status !== "done" || m.scoreA === null || m.scoreB === null) continue;
    a.played++; b.played++;
    a.scoreFor += m.scoreA; a.scoreAgainst += m.scoreB;
    b.scoreFor += m.scoreB; b.scoreAgainst += m.scoreA;
    if (kind === "score") {
      // goals or points: the score itself
      a.pointsFor += m.scoreA; a.pointsAgainst += m.scoreB; b.pointsFor += m.scoreB; b.pointsAgainst += m.scoreA;
    } else if (m.forfeitBy) {
      // a forfeit has no points inside sets: it does not make the pool's set details incomplete
    } else if (validSets(m.sets)) {
      for (const [x, y] of m.sets) { a.pointsFor += x; a.pointsAgainst += y; b.pointsFor += y; b.pointsAgainst += x; }
    } else {
      setDetailsComplete = false;
    }
    if (m.scoreA > m.scoreB) { a.wins++; b.losses++; a.points += rules.win; b.points += rules.loss; }
    else if (m.scoreA < m.scoreB) { b.wins++; a.losses++; b.points += rules.win; a.points += rules.loss; }
    else { a.draws++; b.draws++; a.points += rules.draw; b.points += rules.draw; }
  }
  return { rows, setDetailsComplete };
}

const ratio = (a: number, b: number) => (b === 0 ? (a > 0 ? Number.POSITIVE_INFINITY : 0) : a / b);

// the value of a tie-breaker for a team (higher is better)
function metric(key: string, kind: ScoreKind, t: Tally): number {
  switch (key) {
    case "wins": return t.wins;
    case "goal_difference": return t.scoreFor - t.scoreAgainst;
    case "goals_for": return t.scoreFor;
    case "set_difference": return t.scoreFor - t.scoreAgainst;
    case "sets_for": return t.scoreFor;
    case "set_ratio": return ratio(t.scoreFor, t.scoreAgainst);
    case "point_difference": return t.pointsFor - t.pointsAgainst;
    case "points_for": return t.pointsFor;
    case "point_ratio": return ratio(t.pointsFor, t.pointsAgainst);
    default: return 0; // unreachable: only computable keys are kept
  }
}
const needsSetPoints = (key: string, kind: ScoreKind) => kind === "sets" && (key === "point_difference" || key === "points_for" || key === "point_ratio");

// splits a group of equal teams by a value (higher is better); keeps the order of the groups, best first
function split(group: string[], value: (teamId: string) => number): string[][] {
  const levels = [...new Set(group.map(value))].sort((x, y) => (x === y ? 0 : y > x ? 1 : -1));
  return levels.map((level) => group.filter((teamId) => value(teamId) === level));
}

export function computeStandings(
  teamIds: readonly string[],
  matches: readonly StandingsMatch[],
  rules: StandingsRules,
  kind: ScoreKind,
  nameOf: (teamId: string) => string = (teamId) => teamId,
  options: StandingsOptions = {},
): StandingRow[] {
  const unique = [...new Set(teamIds)];
  const { rows, setDetailsComplete } = tally(unique, matches, rules, kind);
  const track = kind === "sets" && options.trackSetPoints === true;
  // point-based tie-breakers of a sets sport need the details of EVERY counted match, otherwise they would mislead
  const criteria = supportedTiebreakers(kind, rules.tiebreakers, options).filter((key) => !needsSetPoints(key, kind) || (track && setDetailsComplete));
  const miniMode = rules.headToHead ?? "mini_table";

  function resolve(group: string[], from: number): string[][] {
    if (group.length < 2) return [group];
    for (let c = from; c < criteria.length; c++) {
      const key = criteria[c];
      if (key === "head_to_head") {
        // the matches the tied teams played against each other only
        const inGroup = new Set(group);
        const { rows: mini } = tally(group, matches.filter((m) => inGroup.has(m.teamA) && inGroup.has(m.teamB)), rules, kind);
        let parts = split(group, (teamId) => mini.get(teamId)!.points);
        if (parts.length > 1) return parts.flatMap((part) => resolve(part, c + 1));
        if (miniMode === "mini_table") {
          // still level on those matches: the criteria that follow, computed on those matches only
          for (let j = c + 1; j < criteria.length; j++) {
            if (criteria[j] === "head_to_head") continue;
            parts = split(group, (teamId) => metric(criteria[j], kind, mini.get(teamId)!));
            if (parts.length > 1) return parts.flatMap((part) => resolve(part, c + 1));
          }
        }
        continue;
      }
      const parts = split(group, (teamId) => metric(key, kind, rows.get(teamId)!));
      if (parts.length > 1) return parts.flatMap((part) => resolve(part, c + 1));
    }
    return [group]; // nothing separates them: a shared rank
  }

  const ordered: string[][] = split(unique, (teamId) => rows.get(teamId)!.points).flatMap((group) => resolve(group, 0));
  const result: StandingRow[] = [];
  let ahead = 0;
  for (const group of ordered) {
    const sorted = [...group].sort((x, y) => nameOf(x).localeCompare(nameOf(y)) || x.localeCompare(y)); // stable display order
    for (const teamId of sorted) {
      const t = rows.get(teamId)!;
      result.push({
        teamId, played: t.played, wins: t.wins, draws: t.draws, losses: t.losses,
        scoreFor: t.scoreFor, scoreAgainst: t.scoreAgainst, difference: t.scoreFor - t.scoreAgainst,
        pointDifference: kind === "score" ? t.scoreFor - t.scoreAgainst : track && setDetailsComplete ? t.pointsFor - t.pointsAgainst : null,
        points: t.points,
        rank: ahead + 1, tied: group.length > 1,
      });
    }
    ahead += group.length;
  }
  return result;
}
