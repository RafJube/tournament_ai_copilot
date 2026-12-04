import { computeOverallRanking, type OverallRow, type PoolStandingRow } from "./overallRanking";

// Overall ranking of a whole tournament that may have SEVERAL ROUNDS and a FINAL PHASE. The pool tables alone cannot rank it (the bracket
// matches belong to no pool, and a team that goes on appears in the pools of two rounds): the order follows how far each team went.
//   1. the teams of the main bracket: champion, then finalist, then the teams that lost in the semi-finals, the quarter-finals...
//   2. the teams of the consolation bracket, the same way
//   3. the teams that never reached a bracket: those who played the LATEST pools round first, then the earlier ones; inside a round (or a
//      stage of a bracket) the sport's criteria of the overall ranking decide (points, difference...).
// Teams that went the same distance share a rank when they are equal on every criterion (bracket stages: the whole stage shares it).
// Pure: it only reads what the standings engine and the matches already say.

export type FinalStage =
  | { kind: "champion"; bracket: number }
  | { kind: "finalist"; bracket: number } // lost the final, or is in a final not played yet
  | { kind: "knockout"; bracket: number; teams: number } // went as far as the round of `teams` teams (4 = semi-finals, 8 = quarter-finals...)
  | { kind: "pools"; tour: number };
export type FinalRow = OverallRow & { stage: FinalStage };

export type KnockoutMatch = {
  bracket: number;
  round: number; // 0 = first round of the bracket
  teamA: string | null;
  teamB: string | null;
  scoreA: number | null;
  scoreB: number | null;
  status: string;
};

export function computeFinalRanking(input: {
  poolRounds: readonly { tour: number; rows: readonly PoolStandingRow[] }[];
  knockout: readonly KnockoutMatch[];
  criteria?: readonly string[];
}): FinalRow[] {
  // the latest pools round each team played gives its figures (and its pool)
  const base = new Map<string, { row: PoolStandingRow; tour: number }>();
  for (const round of [...input.poolRounds].sort((a, b) => a.tour - b.tour)) for (const row of round.rows) base.set(row.teamId, { row, tour: round.tour });

  // how far each team went in its bracket
  const brackets = [...new Set(input.knockout.map((m) => m.bracket))].sort((a, b) => a - b);
  type Reach = { bracket: number; round: number; last: number; champion: boolean; decided: boolean };
  const reach = new Map<string, Reach>();
  for (const bracket of brackets) {
    const matches = input.knockout.filter((m) => m.bracket === bracket);
    const last = Math.max(...matches.map((m) => m.round));
    const final = matches.find((m) => m.round === last);
    const winner = final && final.status === "done" && final.teamA && final.teamB && final.scoreA !== null && final.scoreB !== null && final.scoreA !== final.scoreB
      ? (final.scoreA > final.scoreB ? final.teamA : final.teamB)
      : null;
    for (const match of matches) {
      for (const team of [match.teamA, match.teamB]) {
        if (!team || !base.has(team)) continue;
        const before = reach.get(team);
        if (!before || match.round > before.round) reach.set(team, { bracket, round: match.round, last, champion: winner === team, decided: winner !== null });
        else if (winner === team) before.champion = true;
      }
    }
  }

  // groups in order: bracket stages, then pools rounds from the latest
  type Group = { rows: PoolStandingRow[]; stage: (row: PoolStandingRow) => FinalStage; shared: boolean };
  const groups: Group[] = [];
  const stageOf = (r: Reach): FinalStage =>
    r.champion ? { kind: "champion", bracket: r.bracket }
    : r.round === r.last ? { kind: "finalist", bracket: r.bracket }
    : { kind: "knockout", bracket: r.bracket, teams: 2 ** (r.last - r.round + 1) };
  const bandOf = (r: Reach) => (r.champion ? -1 : r.last - r.round); // champion, then the final, then the semi-finals...
  for (const bracket of brackets) {
    const own = [...reach.entries()].filter(([, r]) => r.bracket === bracket);
    const bands = [...new Set(own.map(([, r]) => bandOf(r)))].sort((a, b) => a - b);
    for (const band of bands) {
      const ids = own.filter(([, r]) => bandOf(r) === band).map(([id]) => id);
      groups.push({ rows: ids.map((id) => base.get(id)!.row), stage: (row) => stageOf(reach.get(row.teamId)!), shared: true });
    }
  }
  const others = [...base.entries()].filter(([id]) => !reach.has(id));
  const tours = [...new Set(others.map(([, b]) => b.tour))].sort((a, b) => b - a);
  for (const tour of tours) groups.push({ rows: others.filter(([, b]) => b.tour === tour).map(([, b]) => b.row), stage: () => ({ kind: "pools", tour }), shared: false });

  const result: FinalRow[] = [];
  let offset = 0;
  for (const group of groups) {
    const ordered = computeOverallRanking(group.rows, input.criteria); // the order inside the group (its own ranks are used only for pools rounds)
    ordered.forEach((row) => {
      const rank = group.shared ? offset + 1 : offset + row.overallRank;
      const tied = group.shared ? ordered.length > 1 : row.tied;
      result.push({ ...row, overallRank: rank, tied, stage: group.stage(row) });
    });
    offset += ordered.length;
  }
  return result;
}
