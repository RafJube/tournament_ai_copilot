import type { Pair } from "./types";

// Circle method. Returns rounds; in each round every team plays at most once.
// With an odd number of teams one team rests each round (no placeholder match is returned).
export function generateRoundRobin(teamIds: readonly string[]): Pair[][] {
  const teams: (string | null)[] = [...teamIds];
  if (teams.length < 2) return [];
  if (teams.length % 2 === 1) teams.push(null);

  const n = teams.length;
  const rounds: Pair[][] = [];
  let rotation = [...teams];

  for (let r = 0; r < n - 1; r++) {
    const round: Pair[] = [];
    for (let i = 0; i < n / 2; i++) {
      const a = rotation[i];
      const b = rotation[n - 1 - i];
      if (a !== null && b !== null) round.push([a, b]);
    }
    rounds.push(round);
    // keep first fixed, rotate the others
    rotation = [rotation[0], rotation[n - 1], ...rotation.slice(1, n - 1)];
  }
  return rounds;
}
