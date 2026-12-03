import { describe, expect, it } from "vitest";
import { registrationSchema, reviewSchema, teamErrorKey } from "./schemas";

describe("registrationSchema", () => {
  it("trims and accepts valid input", () => {
    expect(registrationSchema.parse({ name: "  Les Mouettes ", contactEmail: " a@b.co " })).toEqual({
      name: "Les Mouettes",
      contactEmail: "a@b.co",
    });
  });
  it.each([
    { name: "", contactEmail: "a@b.co" },
    { name: "x".repeat(81), contactEmail: "a@b.co" },
    { name: "ok", contactEmail: "not-an-email" },
  ])("rejects %j", (input) => {
    expect(registrationSchema.safeParse(input).success).toBe(false);
  });
});

describe("reviewSchema", () => {
  const ids = { teamId: crypto.randomUUID(), tournamentId: crypto.randomUUID() };
  it("accepts organizer statuses only", () => {
    expect(reviewSchema.safeParse({ ...ids, status: "accepted" }).success).toBe(true);
    expect(reviewSchema.safeParse({ ...ids, status: "withdrawn" }).success).toBe(false);
    expect(reviewSchema.safeParse({ ...ids, status: "hacked" }).success).toBe(false);
  });
  it("accepts non-RFC identifiers such as the demo seed ids (regression: Zod 4 uuid() rejected them)", () => {
    const seed = { teamId: "00000000-0000-0000-0000-0000000e0001", tournamentId: "00000000-0000-0000-0000-00000000b001", status: "accepted" };
    expect(reviewSchema.safeParse(seed).success).toBe(true);
  });
  it("rejects malformed ids", () => {
    expect(reviewSchema.safeParse({ teamId: "1", tournamentId: "2", status: "accepted" }).success).toBe(false);
  });
});

describe("teamErrorKey", () => {
  it("maps known errors", () => {
    expect(teamErrorKey({ code: "23505" })).toBe("nameTaken");
    expect(teamErrorKey({ message: "registration_closed" })).toBe("closed");
    expect(teamErrorKey({ message: "tournament_full" })).toBe("full");
    expect(teamErrorKey({ message: "boom" })).toBe("generic");
  });
});
