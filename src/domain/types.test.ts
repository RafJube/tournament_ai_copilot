import { describe, expect, it } from "vitest";
import { isStartedMatch } from "./types";

describe("isStartedMatch", () => {
  it("is true for a match in progress or finished only", () => {
    expect(isStartedMatch("in_progress")).toBe(true);
    expect(isStartedMatch("done")).toBe(true);
    expect(isStartedMatch("scheduled")).toBe(false);
    expect(isStartedMatch("cancelled")).toBe(false);
    expect(isStartedMatch("")).toBe(false);
  });
});
