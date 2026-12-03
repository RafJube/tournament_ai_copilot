import { describe, expect, it } from "vitest";
import { createSportSchema, sportDbErrorKey, sportParseErrorKey, updateSportSchema } from "./schemas";

const valid = {
  slug: "padel",
  name: "  Padel ",
  defaultRules: '{"match_duration_minutes": 60}',
  ruleLimits: '{"match_duration_minutes": {"min": 30, "max": 90}}',
};

describe("createSportSchema", () => {
  it("parses the JSON fields and trims the name", () => {
    const r = createSportSchema.parse(valid);
    expect(r.name).toBe("Padel");
    expect(r.defaultRules).toEqual({ match_duration_minutes: 60 });
    expect(r.ruleLimits).toEqual({ match_duration_minutes: { min: 30, max: 90 } });
  });
  it("treats empty limits as no limit", () => {
    expect(createSportSchema.parse({ ...valid, ruleLimits: "  " }).ruleLimits).toEqual({});
  });
  it.each([
    ["uppercase slug", { slug: "Padel" }],
    ["slug too short", { slug: "p" }],
    ["slug with a space", { slug: "foot 5" }],
    ["slug too long", { slug: "a".repeat(41) }],
    ["empty name", { name: " " }],
    ["name too long", { name: "x".repeat(81) }],
    ["broken JSON", { defaultRules: "{nope" }],
    ["JSON array", { defaultRules: "[1]" }],
    ["JSON string", { defaultRules: '"x"' }],
    ["JSON null", { ruleLimits: "null" }],
    ["oversized JSON", { defaultRules: JSON.stringify({ x: "a".repeat(4000) }) }],
  ])("rejects %s", (_label, override) => {
    expect(createSportSchema.safeParse({ ...valid, ...override }).success).toBe(false);
  });
});

describe("updateSportSchema", () => {
  it("needs the sport id and ignores the slug", () => {
    const { slug: _slug, ...rest } = valid;
    void _slug;
    expect(updateSportSchema.safeParse({ ...rest, id: "00000000-0000-0000-0000-00000000d001" }).success).toBe(true);
    expect(updateSportSchema.safeParse({ ...rest, id: "volley" }).success).toBe(false);
  });
});

describe("error keys", () => {
  it("tells malformed JSON apart from other invalid input", () => {
    const json = createSportSchema.safeParse({ ...valid, defaultRules: "{nope" });
    const other = createSportSchema.safeParse({ ...valid, name: "" });
    expect(json.success || sportParseErrorKey(json.error)).toBe("invalidJson");
    expect(other.success || sportParseErrorKey(other.error)).toBe("invalid");
  });
  it("recognises a duplicate slug", () => {
    expect(sportDbErrorKey({ code: "23505" })).toBe("slugTaken");
    expect(sportDbErrorKey({ code: "42501" })).toBe("generic");
  });
});
