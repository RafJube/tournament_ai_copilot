import { describe, expect, it } from "vitest";
import type { PublicTournament } from "@/lib/tournaments/public";
import { normalizeName, serializeSchedule, serializeTeams, serializeTournamentList } from "./serialize";

const tournament: PublicTournament = {
  id: "t1", slug: "open-demo", name: "Open", startsAt: "2027-06-12T07:00:00Z", endsAt: null, showOverallRanking: false, venue: "Gymnase", status: "open", discipline: "Volleyball",
  pools: [{ id: "p1", name: "Poule A", tour: 1, teams: [{ id: "a", name: "Les Mouettes" }, { id: "b", name: "Les Requins" }] }],
  unassignedTeams: [{ id: "c", name: "Les Hiboux" }],
  fields: [{ id: "f1", name: "Terrain 1" }],
  standings: null,
  rounds: { plan: [], projected: [] },
  matches: [
    { id: "m1", poolId: "p1", tour: 1, stage: "pool", bracket: null, roundNo: null, slot: null, fieldName: "Terrain 1", teamA: "Les Mouettes", teamB: "Les Requins", teamAId: "a", teamBId: "b", sourceA: null, sourceB: null, startsAt: "2027-06-12T07:00:00Z", endsAt: "2027-06-12T07:45:00Z", status: "scheduled", scoreA: null, scoreB: null, sets: null, forfeitTeamId: null, delayMinutes: 0, finishedAt: null },
    { id: "m2", poolId: "p1", tour: 1, stage: "pool", bracket: null, roundNo: null, slot: null, fieldName: null, teamA: "Les Requins", teamB: "Les Hiboux", teamAId: "b", teamBId: "c", sourceA: null, sourceB: null, startsAt: "2027-06-12T08:00:00Z", endsAt: "2027-06-12T08:45:00Z", status: "done", scoreA: 2, scoreB: 1, sets: null, forfeitTeamId: null, delayMinutes: 0, finishedAt: null },
  ],
};

describe("normalizeName", () => {
  it("ignores case, accents and spacing", () => {
    expect(normalizeName("  Les  MOUËTTES ")).toBe("les mouettes");
  });
});

describe("serializeSchedule", () => {
  it("returns pre-formatted venue times", () => {
    const r = serializeSchedule(tournament, { locale: "fr" });
    expect(r.count).toBe(2);
    expect(r.matches[0]).toMatchObject({ pool: "Poule A", field: "Terrain 1", startTime: "09:00", endTime: "09:45", date: "samedi 12 juin 2027", score: null });
    expect(r.matches[1].score).toEqual({ teamA: 2, teamB: 1 });
    expect(r.tournament.timezone).toBe("Europe/Paris");
  });
  it("filters by team, tolerant to accents and case", () => {
    const r = serializeSchedule(tournament, { team: "requins", locale: "fr" });
    expect(r).toMatchObject({ matchedTeams: ["Les Requins"], count: 2 });
    expect(serializeSchedule(tournament, { team: "MOUETTES", locale: "en" })).toMatchObject({ count: 1 });
  });
  it("reports an unknown team explicitly instead of guessing", () => {
    expect(serializeSchedule(tournament, { team: "Les Zèbres", locale: "fr" })).toMatchObject({ matchedTeams: [], count: 0 });
  });
});

describe("serializeTeams / serializeTournamentList", () => {
  it("lists team names only (no ids, e-mails or managers)", () => {
    const json = JSON.stringify(serializeTeams(tournament, "fr"));
    expect(json).toContain("Les Mouettes");
    expect(json).not.toMatch(/@|manager|contact|"id"/);
  });
  it("lists tournaments", () => {
    const r = serializeTournamentList([{ slug: "open-demo", name: "Open", startsAt: "2027-06-12T07:00:00Z", venue: null, status: "open", sport: "Volley", matchesTotal: 0, matchesDone: 0, teamsCount: 0 }], "en");
    expect(r.tournaments[0]).toMatchObject({ slug: "open-demo", date: "Saturday 12 June 2027", venue: null });
  });
});
