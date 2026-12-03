import { describe, expect, it } from "vitest";
import { parseVenueDateTime, toVenueDateTimeInput } from "./time";

describe("venue date-time helpers (Europe/Paris)", () => {
  it("converts summer time (UTC+2)", () => {
    expect(parseVenueDateTime("2027-06-12T09:00")?.toISOString()).toBe("2027-06-12T07:00:00.000Z");
  });
  it("converts winter time (UTC+1)", () => {
    expect(parseVenueDateTime("2027-01-15T09:00")?.toISOString()).toBe("2027-01-15T08:00:00.000Z");
  });
  it("round-trips instants, including around the DST change", () => {
    for (const iso of ["2027-06-12T07:00:00.000Z", "2027-01-15T08:00:00.000Z", "2027-03-28T00:30:00.000Z", "2027-03-28T01:30:00.000Z", "2027-10-31T02:00:00.000Z"]) {
      expect(parseVenueDateTime(toVenueDateTimeInput(iso))?.toISOString()).toBe(iso);
    }
  });
  it("resolves the ambiguous hour of the autumn change deterministically (the later instant)", () => {
    // 02:30 happens twice on 2027-10-31 (CEST then CET); a local time input cannot tell them apart
    expect(parseVenueDateTime("2027-10-31T02:30")?.toISOString()).toBe("2027-10-31T01:30:00.000Z");
  });
  it("formats an instant for the input", () => {
    expect(toVenueDateTimeInput("2027-06-12T07:00:00Z")).toBe("2027-06-12T09:00");
  });
  it("rejects malformed or impossible values", () => {
    expect(parseVenueDateTime("")).toBeNull();
    expect(parseVenueDateTime("2027-06-12 09:00")).toBeNull();
    expect(parseVenueDateTime("2027-02-31T09:00")).toBeNull();
  });
});
