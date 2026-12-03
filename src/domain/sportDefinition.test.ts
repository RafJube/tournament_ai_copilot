import { describe, expect, it } from "vitest";
import { withStandingsDefaults } from "./sportDefinition";

describe("withStandingsDefaults", () => {
  it("writes out the implicit standings options and keeps everything else", () => {
    const rules = { match_duration_minutes: 45, scoring: { type: "sets" }, standings: { win: 3, draw: 0, loss: 0, tiebreakers: ["head_to_head"] } };
    expect(withStandingsDefaults(rules)).toEqual({
      match_duration_minutes: 45,
      scoring: { type: "sets" },
      standings: { win: 3, draw: 0, loss: 0, tiebreakers: ["head_to_head"], head_to_head: "mini_table", overall_ranking: ["points", "difference"] },
    });
  });
  it("never overrides what the sport declares", () => {
    const out = withStandingsDefaults({ standings: { head_to_head: "points", overall_ranking: ["pool_rank", "points"] } }) as { standings: Record<string, unknown> };
    expect(out.standings.head_to_head).toBe("points");
    expect(out.standings.overall_ranking).toEqual(["pool_rank", "points"]);
  });
  it("creates the standings block when there is none, and leaves non-objects alone", () => {
    expect(withStandingsDefaults({ match_duration_minutes: 30 })).toMatchObject({ standings: { overall_ranking: ["points", "difference"] } });
    expect(withStandingsDefaults(null)).toBeNull();
    expect(withStandingsDefaults("x")).toBe("x");
  });
});
