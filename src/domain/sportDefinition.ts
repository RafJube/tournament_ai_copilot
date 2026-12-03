// What a sport DEFINITION says about how a match is recorded, and therefore which tie-breakers can be computed.
// One place for this vocabulary: the standings engine uses it to compute, the admin screen to refuse a definition
// that asks for something the recorded data cannot give. Nothing here is specific to one sport.
//
// In disciplines.default_rules:
//   scoring.type            "score" (goals or points per match) or "sets" (the score of a match = sets won)
//   scoring.track_set_points  true: the score of each set is recorded too (needed by point-based tie-breakers
//                             of a sets sport, e.g. the point difference or the point ratio of volleyball)
//   standings.tiebreakers   ordered list of the keys below
//   standings.head_to_head  "mini_table" (default): among tied teams, rank them on the matches they played against
//                           each other (points, then the criteria that follow, computed on those matches only);
//                           "points": only the points taken against each other, then the overall criteria.

export type ScoreKind = "score" | "sets";
export type ScoringProfile = { kind: ScoreKind; trackSetPoints: boolean };

export function scoringProfile(rules: { scoring?: unknown } | null | undefined): ScoringProfile {
  const scoring = typeof rules?.scoring === "object" && rules.scoring !== null ? (rules.scoring as Record<string, unknown>) : {};
  const kind: ScoreKind = scoring.type === "sets" ? "sets" : "score";
  return { kind, trackSetPoints: kind === "sets" && scoring.track_set_points === true };
}

// key -> where it can be computed. `setPoints`: for a sets sport, only when the points of each set are recorded.
const TIEBREAKERS: Record<string, { score?: true; sets?: true; setPoints?: true }> = {
  head_to_head: { score: true, sets: true },
  wins: { score: true, sets: true },
  goal_difference: { score: true },
  goals_for: { score: true },
  point_difference: { score: true, setPoints: true },
  points_for: { score: true, setPoints: true },
  point_ratio: { score: true, setPoints: true },
  set_difference: { sets: true },
  sets_for: { sets: true },
  set_ratio: { sets: true },
};

export const KNOWN_TIEBREAKERS = Object.keys(TIEBREAKERS);

export function isTiebreakerComputable(key: string, profile: ScoringProfile): boolean {
  const rule = TIEBREAKERS[key];
  if (!rule) return false;
  if (profile.kind === "score") return rule.score === true;
  return rule.sets === true || (rule.setPoints === true && profile.trackSetPoints);
}

// the tie-breakers of the list that this sport can NOT compute (unknown key, or data that is not recorded)
export function unsupportedTiebreakers(profile: ScoringProfile, requested: readonly string[]): string[] {
  return requested.filter((key) => !isTiebreakerComputable(key, profile));
}

// Criteria of the OVERALL ranking of a whole tournament (standings.overall_ranking, in order; default points then
// difference). Teams of different pools never met, so the sport says how they are compared:
//   points             points of the standings (win / draw / loss values of the sport)
//   difference         score for - score against (goals, points or sets won, according to the sport)
//   goal_difference    same as difference, for a score sport
//   set_difference     same as difference, for a sets sport (sets won - sets lost)
//   point_difference   points scored inside the matches: for a sets sport, the points of the sets (only when the sport
//                      records them, scoring.track_set_points); for a score sport, the same as difference
//   score_for          score for (goals, points or sets won)
//   wins               number of wins
//   pool_rank          rank in the pool (1st of every pool before every 2nd...)
//   points_per_match   points divided by matches played (for pools of different sizes)
export const OVERALL_CRITERIA = ["points", "difference", "goal_difference", "set_difference", "point_difference", "score_for", "wins", "pool_rank", "points_per_match"] as const;
export type OverallCriterion = (typeof OVERALL_CRITERIA)[number];
export const DEFAULT_OVERALL_RANKING: readonly OverallCriterion[] = ["points", "difference"];

export const isOverallCriterion = (key: string): key is OverallCriterion => (OVERALL_CRITERIA as readonly string[]).includes(key);

// the criteria that depend on what the sport records: same rule as the pool tie-breakers of the same name
const SPORT_BOUND = new Set(["goal_difference", "set_difference", "point_difference"]);

// the requested criteria this sport cannot use: unknown, or needing data the sport does not record
export function unsupportedOverallCriteria(requested: readonly string[], profile?: ScoringProfile): string[] {
  return requested.filter((key) => {
    if (!isOverallCriterion(key)) return true;
    return profile !== undefined && SPORT_BOUND.has(key) && !isTiebreakerComputable(key, profile);
  });
}

// For the admin screen: the rules as they APPLY, with the standings options that are still implicit (not stored yet)
// written out, so that the admin sees and can edit them. Nothing else is changed; saving stores them.
export function withStandingsDefaults(defaultRules: unknown): unknown {
  if (typeof defaultRules !== "object" || defaultRules === null || Array.isArray(defaultRules)) return defaultRules;
  const rules = { ...(defaultRules as Record<string, unknown>) };
  const standings = typeof rules.standings === "object" && rules.standings !== null && !Array.isArray(rules.standings) ? { ...(rules.standings as Record<string, unknown>) } : {};
  if (standings.head_to_head === undefined) standings.head_to_head = "mini_table";
  if (standings.overall_ranking === undefined) standings.overall_ranking = [...DEFAULT_OVERALL_RANKING];
  rules.standings = standings;
  return rules;
}
