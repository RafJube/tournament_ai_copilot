import { describe, expect, it } from "vitest";
import { groupTournamentRoles } from "./roles";

const a = { id: "t-a", name: "Alpha", slug: "alpha" };
const b = { id: "t-b", name: "Beta", slug: "beta" };

describe("groupTournamentRoles", () => {
  it("returns one entry per tournament with its role", () => {
    expect(groupTournamentRoles([{ role: "organizer", tournaments: a }, { role: "team_manager", tournaments: b }])).toEqual([
      { ...a, roles: ["organizer"] },
      { ...b, roles: ["team_manager"] },
    ]);
  });
  it("merges both roles in the same tournament, organizer first, whatever the row order", () => {
    const rows = [{ role: "team_manager", tournaments: a }, { role: "organizer", tournaments: a }, { role: "team_manager", tournaments: a }];
    expect(groupTournamentRoles(rows)).toEqual([{ ...a, roles: ["organizer", "team_manager"] }]);
  });
  it("accepts the joined tournament as an array (PostgREST shape)", () => {
    expect(groupTournamentRoles([{ role: "organizer", tournaments: [a] }])).toEqual([{ ...a, roles: ["organizer"] }]);
  });
  it("ignores unknown roles and rows without a tournament", () => {
    expect(groupTournamentRoles([{ role: "admin", tournaments: a }, { role: "organizer", tournaments: null }, { role: "organizer", tournaments: [] }])).toEqual([]);
  });
  it("is empty without memberships", () => {
    expect(groupTournamentRoles([])).toEqual([]);
  });
});
