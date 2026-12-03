import { describe, expect, it } from "vitest";
import { checkApiKey, parseBearer, secretsMatch } from "./auth";

const SECRET = "a".repeat(40);

describe("parseBearer", () => {
  it("extracts a token", () => expect(parseBearer("Bearer abc123")).toBe("abc123"));
  it.each([null, undefined, "", "abc", "Basic abc", "Bearer", "Bearer ", "Bearer a b", "bearer abc"])("rejects %s", (v) => {
    expect(parseBearer(v)).toBeNull();
  });
});

describe("secretsMatch", () => {
  it("compares exactly", () => {
    expect(secretsMatch(SECRET, SECRET)).toBe(true);
    expect(secretsMatch(SECRET + "x", SECRET)).toBe(false);
    expect(secretsMatch("", SECRET)).toBe(false);
  });
});

describe("checkApiKey", () => {
  it("accepts the right key", () => expect(checkApiKey(`Bearer ${SECRET}`, SECRET)).toBe("ok"));
  it("refuses a wrong or missing key", () => {
    expect(checkApiKey(`Bearer ${"b".repeat(40)}`, SECRET)).toBe("unauthorized");
    expect(checkApiKey(null, SECRET)).toBe("unauthorized");
  });
  it("fails closed when the secret is missing or too short", () => {
    expect(checkApiKey(`Bearer ${SECRET}`, undefined)).toBe("not_configured");
    expect(checkApiKey("Bearer short", "short")).toBe("not_configured");
    expect(checkApiKey(`Bearer ${SECRET}`, "")).toBe("not_configured");
  });
});
