export type TournamentRole = "organizer" | "team_manager";
export type TournamentRef = { id: string; name: string; slug: string };
export type MembershipRow = { role: string; tournaments: TournamentRef | TournamentRef[] | null };
export type TournamentWithRoles = TournamentRef & { roles: TournamentRole[] };

const ORDER: TournamentRole[] = ["organizer", "team_manager"];
const isRole = (value: string): value is TournamentRole => (ORDER as string[]).includes(value);

// One entry per tournament with every role the user holds in it (a user can be organizer AND team manager).
// Organizer comes first in each entry and tournaments keep the order of the rows. Unknown roles are ignored.
export function groupTournamentRoles(rows: MembershipRow[]): TournamentWithRoles[] {
  const byId = new Map<string, TournamentWithRoles>();
  for (const row of rows) {
    if (!isRole(row.role)) continue;
    const tournament = Array.isArray(row.tournaments) ? row.tournaments[0] : row.tournaments;
    if (!tournament) continue;
    const entry = byId.get(tournament.id) ?? { ...tournament, roles: [] };
    if (!entry.roles.includes(row.role)) entry.roles.push(row.role);
    byId.set(tournament.id, entry);
  }
  return [...byId.values()].map((entry) => ({ ...entry, roles: ORDER.filter((r) => entry.roles.includes(r)) }));
}
