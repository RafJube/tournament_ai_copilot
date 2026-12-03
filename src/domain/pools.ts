// Deterministic split of teams into `poolCount` pools (decision D5: pool count is configurable).
// Teams are dealt one by one, so pool sizes differ by at most 1. The caller decides the input order
// (e.g. registration order or seeding). An AI may later propose a different split; it is only a
// proposal and must go through validation.
export function assignPools(teamIds: readonly string[], poolCount: number): string[][] {
  if (!Number.isInteger(poolCount) || poolCount < 1) {
    throw new RangeError("poolCount must be an integer >= 1");
  }
  const pools: string[][] = Array.from({ length: poolCount }, () => []);
  teamIds.forEach((teamId, index) => pools[index % poolCount].push(teamId));
  return pools;
}

export const MAX_POOLS = 26;

// 0 -> "A", 1 -> "B", ... (pool names are "<prefix> A", "<prefix> B"...)
export function poolLetter(index: number): string {
  if (!Number.isInteger(index) || index < 0 || index >= MAX_POOLS) throw new RangeError("pool index out of range");
  return String.fromCharCode(65 + index);
}
