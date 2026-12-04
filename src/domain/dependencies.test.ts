import { describe, expect, it } from "vitest";
import { computeDependencies, type DependencyItem } from "./dependencies";

const base: DependencyItem = { id: "", tour: 1, stage: "pool", bracket: null, round: null, slot: null, sources: [] };
const pool = (id: string, tour = 1): DependencyItem => ({ ...base, id, tour });
const ko = (id: string, round: number, slot: number, sources: DependencyItem["sources"]): DependencyItem => ({ ...base, id, tour: 2, stage: "knockout", bracket: 1, round, slot, sources });

describe("computeDependencies", () => {
  const items: DependencyItem[] = [
    pool("a1"), pool("a2"), pool("b1"), pool("b2"),
    ko("q0", 0, 0, [{ k: "rank", tour: 1, pool: 0, rank: 1 }, { k: "rank", tour: 1, pool: 1, rank: 2 }]),
    ko("q1", 0, 1, [{ k: "rank", tour: 1, pool: 1, rank: 1 }, { k: "rank", tour: 1, pool: 0, rank: 2 }]),
    ko("final", 1, 0, [{ k: "winner", tour: 2, bracket: 1, round: 0, slot: 0 }, { k: "winner", tour: 2, bracket: 1, round: 0, slot: 1 }]),
  ];
  const deps = computeDependencies(items);
  it("a team coming from a round waits for EVERY match of that round, not only of its own pool", () => {
    // q0 is made of the 1st of pool A and the 2nd of pool B: it still waits for the whole first round (a1, a2, b1, b2)
    expect([...(deps.get("q0") ?? [])].sort()).toEqual(["a1", "a2", "b1", "b2"]);
    expect([...(deps.get("q1") ?? [])].sort()).toEqual(["a1", "a2", "b1", "b2"]);
  });
  it("a winner waits for the match it comes from", () => {
    expect([...(deps.get("final") ?? [])].sort()).toEqual(["q0", "q1"]);
  });
  it("a match whose teams are known has no dependency", () => {
    expect(deps.has("a1")).toBe(false);
  });
});
