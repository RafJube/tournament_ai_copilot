import { describe, expect, it } from "vitest";
import { en } from "./en";
import { fr } from "./fr";
import { isLocale, negotiateLocale } from "./index";

// every leaf key of the reference dictionary (fr) must exist in the other languages
function keys(obj: Record<string, unknown>, prefix = ""): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    typeof v === "object" && v !== null ? keys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

describe("messages", () => {
  it("en has exactly the same keys as fr", () => {
    expect(keys(en)).toEqual(keys(fr));
  });
  it("has no empty text", () => {
    for (const dict of [fr, en]) {
      const flat = JSON.stringify(dict);
      expect(flat).not.toContain('""');
    }
  });
});

describe("locale helpers", () => {
  it("validates locales", () => {
    expect(isLocale("fr")).toBe(true);
    expect(isLocale("en")).toBe(true);
    expect(isLocale("de")).toBe(false);
    expect(isLocale(undefined)).toBe(false);
  });
  it("negotiates from Accept-Language", () => {
    expect(negotiateLocale("en-US,en;q=0.9,fr;q=0.8")).toBe("en");
    expect(negotiateLocale("fr-FR,fr;q=0.9")).toBe("fr");
    expect(negotiateLocale("de-DE,de;q=0.9,en;q=0.5")).toBe("en");
    expect(negotiateLocale("de-DE")).toBe("fr");
    expect(negotiateLocale(null)).toBe("fr");
  });
});
