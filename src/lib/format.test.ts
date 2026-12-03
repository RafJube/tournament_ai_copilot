import { describe, expect, it } from "vitest";
import { formatDate, formatTimeRange } from "./format";

describe("format", () => {
  it("formats times in the venue time zone (summer = UTC+2)", () => {
    expect(formatTimeRange("2027-06-12T07:00:00Z", "2027-06-12T07:45:00Z")).toBe("09:00 – 09:45");
    expect(formatTimeRange("2027-06-12T07:00:00Z", "2027-06-12T07:45:00Z", "en")).toBe("09:00 – 09:45");
  });
  it("formats the date in the chosen language", () => {
    expect(formatDate("2027-06-12T07:00:00Z", "fr")).toBe("samedi 12 juin 2027");
    expect(formatDate("2027-06-12T07:00:00Z", "en")).toBe("Saturday 12 June 2027");
  });
});
