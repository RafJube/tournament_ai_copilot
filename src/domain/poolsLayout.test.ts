import { describe, expect, it } from "vitest";
import { containerOf, containersFromTeams, moveTeam, sameLayout, toLayoutItems, UNASSIGNED } from "./poolsLayout";

const teams = [
  { id: "t1", pool_id: "pA", pool_position: 1 },
  { id: "t2", pool_id: "pA", pool_position: 0 },
  { id: "t3", pool_id: "pB", pool_position: null },
  { id: "t4", pool_id: null, pool_position: null },
  { id: "t5", pool_id: "gone", pool_position: 0 },
];
const base = () => containersFromTeams(["pA", "pB"], teams);

describe("containersFromTeams", () => {
  it("groups teams by pool in position order; unknown or missing pools go to unassigned", () => {
    // t5 has a position (0), t4 has none: positioned teams come first
    expect(base()).toEqual({ [UNASSIGNED]: ["t5", "t4"], pA: ["t2", "t1"], pB: ["t3"] });
  });
  it("creates empty containers for pools without teams", () => {
    expect(containersFromTeams(["pA", "pB"], [])).toEqual({ [UNASSIGNED]: [], pA: [], pB: [] });
  });
});

describe("moveTeam", () => {
  it("reorders inside a pool", () => {
    expect(moveTeam(base(), "t1", "pA", 0).pA).toEqual(["t1", "t2"]);
    expect(moveTeam(base(), "t2", "pA", 1).pA).toEqual(["t1", "t2"]);
  });
  it("moves to another pool at a given place, and to unassigned", () => {
    const moved = moveTeam(base(), "t1", "pB", 0);
    expect(moved.pA).toEqual(["t2"]);
    expect(moved.pB).toEqual(["t1", "t3"]);
    expect(moveTeam(base(), "t2", UNASSIGNED, 5)[UNASSIGNED]).toEqual(["t5", "t4", "t2"]);
  });
  it("clamps the index and tolerates odd values", () => {
    expect(moveTeam(base(), "t3", "pA", 99).pA).toEqual(["t2", "t1", "t3"]);
    expect(moveTeam(base(), "t3", "pA", -4).pA).toEqual(["t3", "t2", "t1"]);
    expect(moveTeam(base(), "t3", "pA", Number.NaN).pA).toEqual(["t2", "t1", "t3"]);
    expect(moveTeam(base(), "t3", "pA", 0.9).pA).toEqual(["t3", "t2", "t1"]);
  });
  it("ignores an unknown team or container and never mutates its input", () => {
    const c = base();
    const copy = structuredClone(c);
    expect(moveTeam(c, "nope", "pA", 0)).toBe(c);
    expect(moveTeam(c, "t1", "nope", 0)).toBe(c);
    moveTeam(c, "t1", "pB", 0);
    expect(c).toEqual(copy);
  });
  it("keeps every team exactly once", () => {
    const moved = moveTeam(moveTeam(base(), "t1", "pB", 1), "t4", "pA", 0);
    const all = Object.values(moved).flat().sort();
    expect(all).toEqual(["t1", "t2", "t3", "t4", "t5"]);
    expect(containerOf(moved, "t4")).toBe("pA");
  });
});

describe("toLayoutItems / sameLayout", () => {
  it("lists one item per team with its pool and its position", () => {
    expect(toLayoutItems({ [UNASSIGNED]: ["t4"], pA: ["t2", "t1"], pB: [] })).toEqual([
      { team_id: "t4", pool_id: null, position: 0 },
      { team_id: "t2", pool_id: "pA", position: 0 },
      { team_id: "t1", pool_id: "pA", position: 1 },
    ]);
  });
  it("detects a real change and ignores container order", () => {
    expect(sameLayout(base(), base())).toBe(true);
    expect(sameLayout(base(), moveTeam(base(), "t1", "pA", 0))).toBe(false);
    expect(sameLayout({ pA: ["t1"], pB: [] }, { pB: [], pA: ["t1"] })).toBe(true);
  });
});

import { layoutVersion } from "./poolsLayout";

describe("layoutVersion", () => {
  it("is the same for the same layout whatever the key order, and changes with any move", () => {
    const a = { pA: ["t1", "t2"], pB: ["t3"], [UNASSIGNED]: [] as string[] };
    const b = { [UNASSIGNED]: [] as string[], pB: ["t3"], pA: ["t1", "t2"] };
    expect(layoutVersion(a)).toBe(layoutVersion(b));
    expect(layoutVersion(moveTeam(a, "t2", "pB", 0))).not.toBe(layoutVersion(a)); // another pool
    expect(layoutVersion(moveTeam(a, "t2", "pA", 0))).not.toBe(layoutVersion(a)); // another order
  });
  it("tells an empty pool from a missing one", () => {
    expect(layoutVersion({ pA: [], pB: ["t1"] })).not.toBe(layoutVersion({ pB: ["t1"] }));
  });
});
