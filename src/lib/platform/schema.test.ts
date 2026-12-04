import { describe, expect, it } from "vitest";
import { brandCss, DEFAULT_SETTINGS, detectLogoType, normalizeSettings, platformSettingsSchema, readableOn } from "./schema";

describe("platform settings", () => {
  it("accepts a hex colour and 1 to 5 proposals", () => {
    expect(platformSettingsSchema.safeParse({ brandColor: "#0d1c2d", aiProposalCount: "4", aiDailyLimit: 10, maxTournaments: 5 }).success).toBe(true);
    expect(platformSettingsSchema.safeParse({ brandColor: "red", aiProposalCount: 3, aiDailyLimit: 5, maxTournaments: 5 }).success).toBe(false);
    expect(platformSettingsSchema.safeParse({ brandColor: "#0D1C2D", aiProposalCount: 0, aiDailyLimit: 5, maxTournaments: 5 }).success).toBe(false);
    expect(platformSettingsSchema.safeParse({ brandColor: "#0D1C2D", aiProposalCount: 6, aiDailyLimit: 5, maxTournaments: 5 }).success).toBe(false);
  });
  it("limits the daily AI requests to 1-100", () => {
    const base = { brandColor: "#0D1C2D", aiProposalCount: 3, maxTournaments: 5 };
    expect(platformSettingsSchema.safeParse({ ...base, aiDailyLimit: 0 }).success).toBe(false);
    expect(platformSettingsSchema.safeParse({ ...base, aiDailyLimit: 101 }).success).toBe(false);
    expect(platformSettingsSchema.safeParse({ ...base, aiDailyLimit: 100 }).success).toBe(true);
  });
  it("limits the tournaments per account to 1-100", () => {
    const base = { brandColor: "#0D1C2D", aiProposalCount: 3, aiDailyLimit: 5 };
    expect(platformSettingsSchema.safeParse({ ...base, maxTournaments: 0 }).success).toBe(false);
    expect(platformSettingsSchema.safeParse({ ...base, maxTournaments: 101 }).success).toBe(false);
    expect(platformSettingsSchema.safeParse({ ...base, maxTournaments: 20 }).success).toBe(true);
  });
  it("falls back to the defaults when the row is missing or wrong", () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({ brand_color: "nope", ai_proposal_count: 3 })).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({ brand_color: "#112233", ai_proposal_count: 5 })).toEqual({ brandColor: "#112233", aiProposalCount: 5, aiDailyLimit: 5, maxTournaments: 5, logoVersion: 0 });
  });
  it("picks a readable text colour", () => {
    expect(readableOn("#0D1C2D")).toBe("#ffffff");
    expect(readableOn("#FFE066")).toBe("#0b1220");
  });
  it("builds the CSS only for a valid colour", () => {
    expect(brandCss("#0D1C2D")).toContain("--primary:#0D1C2D");
    expect(brandCss("javascript:1")).toBe("");
  });
  it("recognises a logo from its bytes, not from its name", () => {
    expect(detectLogoType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2]))).toBe("image/png");
    expect(detectLogoType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(detectLogoType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe("image/svg+xml");
    expect(detectLogoType(new TextEncoder().encode("<html><script>alert(1)</script>"))).toBeNull();
    expect(detectLogoType(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});
