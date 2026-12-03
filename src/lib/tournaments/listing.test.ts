import { describe, expect, it } from "vitest";
import { distinct, filterTournaments, groupTournaments } from "./listing";

const t = (name: string, status: string, startsAt: string, sport = "Volley", venue: string | null = "Gymnase") => ({ name, status, startsAt, sport, venue });
const list = [
  t("Open Élan", "open", "2027-03-01"),
  t("Coupe A", "done", "2026-01-10", "Foot", "Stade"),
  t("Coupe B", "done", "2026-05-10", "Foot", "Stade"),
  t("Live", "running", "2026-12-03"),
  t("Tôt", "open", "2027-01-01", "Hand", null),
];

describe("filterTournaments", () => {
  it("ignores accents and case in the name", () => {
    expect(filterTournaments(list, { q: "elan" }).map((x) => x.name)).toEqual(["Open Élan"]);
    expect(filterTournaments(list, { q: "COUPE" })).toHaveLength(2);
  });
  it("filters by sport and venue, and combines", () => {
    expect(filterTournaments(list, { sport: "Foot" })).toHaveLength(2);
    expect(filterTournaments(list, { venue: "Stade" })).toHaveLength(2);
    expect(filterTournaments(list, { sport: "Foot", q: "b" }).map((x) => x.name)).toEqual(["Coupe B"]);
    expect(filterTournaments(list, {})).toHaveLength(5);
    expect(filterTournaments(list, { status: "open" }).map((x) => x.name)).toEqual(["Open Élan", "Tôt"]);
    expect(filterTournaments(list, { status: "done", sport: "Hand" })).toHaveLength(0);
  });
});

describe("groupTournaments", () => {
  it("orders finished, running, upcoming; finished most recent first, upcoming soonest first", () => {
    const groups = groupTournaments(list);
    expect(groups.map((g) => g.key)).toEqual(["done", "running", "open"]);
    expect(groups[0].items.map((x) => x.name)).toEqual(["Coupe B", "Coupe A"]);
    expect(groups[2].items.map((x) => x.name)).toEqual(["Tôt", "Open Élan"]);
  });
  it("omits empty groups", () => {
    expect(groupTournaments([t("x", "running", "2026-01-01")]).map((g) => g.key)).toEqual(["running"]);
  });
});

describe("distinct", () => {
  it("sorts and removes empties", () => {
    expect(distinct(["b", "a", "b", null, ""])).toEqual(["a", "b"]);
  });
});
