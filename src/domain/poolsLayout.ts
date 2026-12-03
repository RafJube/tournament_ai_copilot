// Pools board (drag and drop): teams live in containers = the pools plus "unassigned".
// Pure functions: the screen only calls them, the server re-validates everything and the database checks again.

export const UNASSIGNED = "none";
export type Containers = Record<string, string[]>; // container id (pool id or UNASSIGNED) -> ordered team ids

export type LayoutItem = { team_id: string; pool_id: string | null; position: number };

// Teams grouped by pool, in position order (teams without a valid pool go to "unassigned").
export function containersFromTeams(
  poolIds: readonly string[],
  teams: readonly { id: string; pool_id: string | null; pool_position: number | null }[],
): Containers {
  const containers: Containers = { [UNASSIGNED]: [] };
  for (const id of poolIds) containers[id] = [];
  const sorted = [...teams].sort((a, b) => (a.pool_position ?? Number.MAX_SAFE_INTEGER) - (b.pool_position ?? Number.MAX_SAFE_INTEGER));
  for (const team of sorted) {
    const key = team.pool_id !== null && team.pool_id in containers ? team.pool_id : UNASSIGNED;
    containers[key].push(team.id);
  }
  return containers;
}

export function containerOf(containers: Containers, teamId: string): string | null {
  for (const [key, ids] of Object.entries(containers)) if (ids.includes(teamId)) return key;
  return null;
}

// Moves a team to `targetContainer` at `index` (clamped). Returns a NEW object; the input is never changed.
// Works inside a container (reorder) and across containers. Unknown team or container: nothing changes.
export function moveTeam(containers: Containers, teamId: string, targetContainer: string, index: number): Containers {
  const source = containerOf(containers, teamId);
  if (source === null || !(targetContainer in containers)) return containers;
  const next: Containers = Object.fromEntries(Object.entries(containers).map(([key, ids]) => [key, [...ids]]));
  const from = next[source].indexOf(teamId);
  next[source].splice(from, 1);
  const clamped = Math.max(0, Math.min(Number.isFinite(index) ? Math.trunc(index) : next[targetContainer].length, next[targetContainer].length));
  next[targetContainer].splice(clamped, 0, teamId);
  return next;
}

export function sameLayout(a: Containers, b: Containers): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    const x = a[key] ?? [];
    const y = b[key] ?? [];
    if (x.length !== y.length || x.some((id, i) => id !== y[i])) return false;
  }
  return true;
}

// What is sent to the server: one item per team, with its pool (null = unassigned) and its position in that pool.
export function toLayoutItems(containers: Containers): LayoutItem[] {
  return Object.entries(containers).flatMap(([key, ids]) =>
    ids.map((teamId, position) => ({ team_id: teamId, pool_id: key === UNASSIGNED ? null : key, position })),
  );
}

// A stable fingerprint of a layout. The client sends the version it believes the server holds; the server refuses
// the change when the real layout differs (someone else moved a team, or the screen was out of date): a stale screen
// must never overwrite a more recent layout.
export function layoutVersion(containers: Containers): string {
  return Object.keys(containers)
    .sort()
    .map((key) => `${key}=${containers[key].join(",")}`)
    .join(";");
}
