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

import { summarizeFunctions } from "./roles";

describe("summarizeFunctions", () => {
  it("lists the platform role first, then tournament roles, each once", () => {
    expect(summarizeFunctions({ isAdmin: true, roles: ["team_manager", "organizer", "organizer"] })).toEqual(["admin", "organizer", "team_manager"]);
    expect(summarizeFunctions({ isAdmin: false, roles: ["team_manager", "organizer"] })).toEqual(["organizer", "team_manager"]);
  });
  it("handles a single function, none, and unknown roles", () => {
    expect(summarizeFunctions({ isAdmin: true, roles: [] })).toEqual(["admin"]);
    expect(summarizeFunctions({ isAdmin: false, roles: ["team_manager"] })).toEqual(["team_manager"]);
    expect(summarizeFunctions({ isAdmin: false, roles: [] })).toEqual([]);
    expect(summarizeFunctions({ isAdmin: false, roles: ["superuser", ""] })).toEqual([]);
  });
});
