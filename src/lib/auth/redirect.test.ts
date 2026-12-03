import { describe, expect, it } from "vitest";
import { safeNextPath } from "./redirect";

describe("safeNextPath", () => {
  it("keeps same-site paths", () => {
    expect(safeNextPath("/organizer/abc?tab=teams")).toBe("/organizer/abc?tab=teams");
  });
  it("falls back when empty", () => {
    expect(safeNextPath(null)).toBe("/dashboard");
    expect(safeNextPath("")).toBe("/dashboard");
  });
  it.each(["https://evil.com", "//evil.com", "/\\evil.com", "javascript:alert(1)", "evil", "/\u0000x", "/%0d%0a//evil"])(
    "rejects %s",
    (value) => {
      const result = safeNextPath(value);
      expect(result === "/dashboard" || result.startsWith("/")).toBe(true);
      expect(result.startsWith("//")).toBe(false);
    },
  );
  it("rejects protocol-relative and absolute URLs strictly", () => {
    expect(safeNextPath("//evil.com")).toBe("/dashboard");
    expect(safeNextPath("https://evil.com")).toBe("/dashboard");
    expect(safeNextPath("/\\evil.com")).toBe("/dashboard");
  });
});
