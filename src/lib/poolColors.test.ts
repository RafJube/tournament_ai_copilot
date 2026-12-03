import { describe, expect, it } from "vitest";
import { poolColor, poolColorMap } from "./poolColors";

describe("poolColor", () => {
  it("gives each of the first 8 pools its own colour", () => {
    const headers = new Set(Array.from({ length: 8 }, (_, i) => poolColor(i).header));
    expect(headers.size).toBe(8);
  });
  it("is stable, wraps after 8 and has a neutral colour for no pool", () => {
    expect(poolColor(0)).toBe(poolColor(0));
    expect(poolColor(8)).toBe(poolColor(0));
    expect(poolColor(null).header).toContain("bg-muted");
    expect(poolColor(-1)).toBe(poolColor(undefined));
  });
  it("maps pool ids in order", () => {
    const map = poolColorMap(["p1", "p2"]);
    expect(map.get("p1")).toBe(poolColor(0));
    expect(map.get("p2")).toBe(poolColor(1));
    expect(map.get("nope")).toBeUndefined();
  });
});
