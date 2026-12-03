import { DEFAULT_OVERALL_RANKING, isOverallCriterion, type OverallCriterion } from "./sportDefinition";

// Overall ranking of a whole tournament played in pools (an organizer's option). The ORDER OF THE CRITERIA comes
// from the sport's definition (standings.overall_ranking; default: points, then difference), see sportDefinition.ts.
// Teams still equal on every criterion share a rank (1, 1, 3). Pure and sport-agnostic: it only reads what the
// standings engine already computed.

export type PoolStandingRow = {
  teamId: string;
  teamName: string;
  poolId: string;
  poolName: string;
  rank: number; // rank inside the pool
  played: number;
  wins: number;
  draws: number;
  losses: number;
  scoreFor: number;
  scoreAgainst: number;
  difference: number;
  pointDifference?: number | null; // points scored inside the matches (null: unknown for this pool)
  points: number;
};

export type OverallRow = PoolStandingRow & { overallRank: number; tied: boolean };

const per = (value: number, played: number) => (played > 0 ? value / played : 0);
const EPSILON = 1e-9;

// smaller is better (every criterion is turned into "ascending")
function value(criterion: OverallCriterion, row: PoolStandingRow): number {
  switch (criterion) {
    case "points": return -row.points;
    case "difference":
    case "goal_difference":
    case "set_difference": return -row.difference;
    case "point_difference": return -(row.pointDifference ?? 0);
    case "score_for": return -row.scoreFor;
    case "wins": return -row.wins;
    case "pool_rank": return row.rank;
    case "points_per_match": return -per(row.points, row.played);
  }
}

export function computeOverallRanking(rows: readonly PoolStandingRow[], criteria: readonly string[] = DEFAULT_OVERALL_RANKING): OverallRow[] {
  // a criterion that cannot be known for some team (set points missing) is skipped for everybody: never guessed
  const known = (criterion: string) => criterion !== "point_difference" || rows.every((row) => row.pointDifference !== null && row.pointDifference !== undefined);
  const used = criteria.filter(isOverallCriterion).filter(known);
  const order: readonly OverallCriterion[] = used.length > 0 ? used : DEFAULT_OVERALL_RANKING;
  const keyed = rows.map((row) => ({ row, key: order.map((criterion) => value(criterion, row)) }));
  const compare = (a: number[], b: number[]) => {
    for (let i = 0; i < a.length; i++) {
      if (Math.abs(a[i] - b[i]) > EPSILON) return a[i] - b[i];
    }
    return 0;
  };
  keyed.sort((x, y) => compare(x.key, y.key) || x.row.teamName.localeCompare(y.row.teamName) || x.row.teamId.localeCompare(y.row.teamId));

  const result: OverallRow[] = [];
  keyed.forEach((item, index) => {
    const previous = index > 0 ? keyed[index - 1] : null;
    const sameAsPrevious = previous !== null && compare(previous.key, item.key) === 0;
    const overallRank = sameAsPrevious ? result[index - 1].overallRank : index + 1;
    if (sameAsPrevious) result[index - 1] = { ...result[index - 1], tied: true };
    result.push({ ...item.row, overallRank, tied: sameAsPrevious });
  });
  return result;
}
