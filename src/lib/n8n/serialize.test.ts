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

describe("serializeSchedule: final phase and winner", () => {
  const m = (over: Partial<PublicTournament["matches"][number]>) => ({
    id: "x", poolId: null, tour: 1, stage: "pool" as const, bracket: null, roundNo: null, slot: null, fieldName: "Terrain 1", teamA: "", teamB: "", teamAId: null, teamBId: null,
    sourceA: null, sourceB: null, startsAt: "2027-06-12T07:00:00Z", endsAt: "2027-06-12T07:30:00Z", status: "done" as const, scoreA: null, scoreB: null, sets: null,
    forfeitTeamId: null, delayMinutes: 0, finishedAt: null, ...over,
  });
  const two: PublicTournament = {
    ...tournament, status: "done", discipline: "Football",
    standings: { rules: { win: 3, draw: 1, loss: 0, tiebreakers: [], head_to_head: "mini_table" } as never, kind: "score", trackSetPoints: false, overallRanking: ["points", "difference"] },
    pools: [{ id: "p1", name: "Poule A", tour: 1, teams: [{ id: "a", name: "Alpha" }, { id: "b", name: "Bravo" }] }, { id: "p2", name: "Poule B", tour: 1, teams: [{ id: "c", name: "Charlie" }, { id: "d", name: "Delta" }] }],
    rounds: { plan: [{ tour: 1, type: "pools", pools: 2, qualifiers: 1, brackets: 1, size: null }, { tour: 2, type: "knockout", pools: 0, qualifiers: 0, brackets: 1, size: 2 }] as never, projected: [] },
    matches: [
      m({ id: "1", poolId: "p1", teamA: "Alpha", teamB: "Bravo", teamAId: "a", teamBId: "b", scoreA: 2, scoreB: 0 }),
      m({ id: "2", poolId: "p2", teamA: "Charlie", teamB: "Delta", teamAId: "c", teamBId: "d", scoreA: 1, scoreB: 0 }),
      m({ id: "3", tour: 2, stage: "knockout", bracket: 1, roundNo: 0, slot: 0, teamA: "Alpha", teamB: "Charlie", teamAId: "a", teamBId: "c", scoreA: 0, scoreB: 3 }),
    ],
  };
  it("names the winner of each finished match and the champion of the final phase", () => {
    const r = serializeSchedule(two, { locale: "fr" });
    expect(r.matches.map((x) => x.winner)).toEqual(["Alpha", "Charlie", "Charlie"]);
    expect(r.matches[2]).toMatchObject({ round: 2, stage: "knockout", phase: expect.stringContaining("Finale") });
    expect(r.outcome).toMatchObject({ champion: "Charlie", runnerUp: "Alpha" });
    expect(r.outcome.ranking.slice(0, 2)).toMatchObject([{ rank: 1, team: "Charlie", reached: "Vainqueur" }, { rank: 2, team: "Alpha", reached: "Finaliste" }]);
  });
  it("does not name a champion before the final is played", () => {
    const open = { ...two, matches: two.matches.map((x) => (x.stage === "knockout" ? { ...x, status: "scheduled" as const, scoreA: null, scoreB: null } : x)) };
    expect(serializeSchedule(open, { locale: "en" }).outcome.champion).toBeNull();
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
