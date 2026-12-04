import { describe, expect, it } from "vitest";
import { fr } from "@/lib/i18n/fr";
import { makeKnockoutLabeler, makeSourceLabeler } from "@/lib/sourceLabel";

const pools = [{ name: "Poule A", tour: 1 }, { name: "Poule B", tour: 1 }, { name: "Poule A · T2", tour: 2 }];
// a bracket of 8 with 2 byes: round 0 has the matches at slots 1 and 3 only, then 2 semi-finals and a final
const rounds = [{ tour: 3, bracket: 1, round: 0, slot: 1 }, { tour: 3, bracket: 1, round: 0, slot: 3 }, { tour: 3, bracket: 1, round: 1, slot: 0 }, { tour: 3, bracket: 1, round: 1, slot: 1 }, { tour: 3, bracket: 1, round: 2, slot: 0 }];
const label = makeSourceLabeler({ pools, knockoutRounds: rounds, t: fr, locale: "fr" });

describe("makeSourceLabeler", () => {
  it("names a rank by its pool", () => {
    expect(label({ k: "rank", tour: 1, pool: 1, rank: 2 })).toBe("2e Poule B");
    expect(label({ k: "rank", tour: 1, pool: 0, rank: 1 })).toBe("1er Poule A");
    expect(label({ k: "rank", tour: 2, pool: 0, rank: 1 })).toBe("1er Poule A · T2");
  });
  it("names the best of a rank across the pools", () => {
    expect(label({ k: "best", tour: 1, rank: 3, nth: 1 })).toBe("Meilleur 3e");
    expect(label({ k: "best", tour: 1, rank: 3, nth: 2 })).toBe("2e meilleur 3e");
  });
  it("numbers a winner among the matches the round really has (a bracket with byes has no 'Quarter-final 4')", () => {
    expect(label({ k: "winner", tour: 3, bracket: 1, round: 0, slot: 1 })).toBe("Vainqueur Quarts de finale 1");
    expect(label({ k: "winner", tour: 3, bracket: 1, round: 0, slot: 3 })).toBe("Vainqueur Quarts de finale 2");
    expect(label({ k: "winner", tour: 3, bracket: 1, round: 1, slot: 1 })).toBe("Vainqueur Demi-finales 2");
  });
  it("says 'to be determined' for nothing", () => {
    expect(label(null)).toBe("À déterminer");
  });
});

describe("makeKnockoutLabeler", () => {
  it("names the round from how many rounds the bracket has after it", () => {
    const l = makeKnockoutLabeler(rounds, fr);
    expect([0, 1, 2].map((r) => l(3, 1, r))).toEqual(["Tableau principal · Quarts de finale", "Tableau principal · Demi-finales", "Tableau principal · Finale"]);
  });
});
