import { describe, expect, it } from "vitest";
import { missingTeamCount, placeholderNames } from "./placeholders";

describe("empty teams", () => {
  it("counts the teams missing to reach the wanted number", () => {
    expect(missingTeamCount(16, 11)).toBe(5);
    expect(missingTeamCount(16, 16)).toBe(0);
    expect(missingTeamCount(8, 12)).toBe(0);
    expect(missingTeamCount(null, 3)).toBe(0);
  });
  it("numbers them after the real teams", () => {
    expect(placeholderNames(3, 11, "Équipe")).toEqual(["Équipe 12", "Équipe 13", "Équipe 14"]);
  });
  it("skips names already taken", () => {
    expect(placeholderNames(2, 11, "Équipe", ["équipe 12"])).toEqual(["Équipe 13", "Équipe 14"]);
  });
});
