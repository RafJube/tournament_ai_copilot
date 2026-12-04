import { describe, expect, it } from "vitest";
import { canStartMatch } from "./startRules";
import type { Match } from "./types";

const at = (h: number, m = 0) => new Date(Date.UTC(2027, 5, 12, h, m));
const m = (id: string, a: string, b: string, field: string | null, start: Date, status: Match["status"] = "scheduled", extra: Partial<Match> = {}): Match =>
  ({ id, poolId: "p", fieldId: field, teamA: a, teamB: b, startsAt: start, endsAt: new Date(start.getTime() + 15 * 60_000), status, ...extra });

describe("canStartMatch", () => {
  it("is impossible while a team is not known yet (a match of a later round)", () => {
    expect(canStartMatch([m("n1", "ref:rank:1:0:1", "d", "f1", at(9))], "n1")).toBe(false);
    expect(canStartMatch([m("n1", "c", "ref:win:2:1:0:0", "f1", at(9))], "n1")).toBe(false);
  });
  it("is possible for the next match of a field when the previous one is finished", () => {
    const list = [m("p1", "a", "b", "f1", at(9), "done"), m("n1", "c", "d", "f1", at(9, 20))];
    expect(canStartMatch(list, "n1")).toBe(true);
  });
  it("is possible for the first match of a field", () => {
    expect(canStartMatch([m("n1", "c", "d", "f1", at(9))], "n1")).toBe(true);
  });
  it("is not possible while the previous match of the field is not finished", () => {
    expect(canStartMatch([m("p1", "a", "b", "f1", at(9)), m("n1", "c", "d", "f1", at(9, 20))], "n1")).toBe(false); // still to play
    expect(canStartMatch([m("p1", "a", "b", "f1", at(9), "in_progress"), m("n1", "c", "d", "f1", at(9, 20))], "n1")).toBe(false);
  });
  it("only the next match of the field: the one after it waits", () => {
    const list = [m("p1", "a", "b", "f1", at(9), "done"), m("n1", "c", "d", "f1", at(9, 20)), m("n2", "e", "f", "f1", at(9, 40))];
    expect(canStartMatch(list, "n1")).toBe(true);
    expect(canStartMatch(list, "n2")).toBe(false);
  });
  it("cancelled and forfeited matches do not count as the previous match", () => {
    const list = [m("p1", "a", "b", "f1", at(9), "cancelled"), m("p2", "g", "h", "f1", at(9, 10), "done", { forfeited: true }), m("n1", "c", "d", "f1", at(9, 20))];
    expect(canStartMatch(list, "n1")).toBe(true);
  });
  it("is not possible when one of its teams is playing another match, or when something is in progress on its field", () => {
    expect(canStartMatch([m("live", "c", "x", "f2", at(9), "in_progress"), m("n1", "c", "d", "f1", at(9, 20))], "n1")).toBe(false);
    expect(canStartMatch([m("live", "x", "y", "f1", at(9), "in_progress"), m("n1", "c", "d", "f1", at(9, 20))], "n1")).toBe(false);
  });
  it("is not possible for a match that is not scheduled, has no field or does not exist", () => {
    expect(canStartMatch([m("n1", "c", "d", "f1", at(9), "in_progress")], "n1")).toBe(false);
    expect(canStartMatch([m("n1", "c", "d", "f1", at(9), "done")], "n1")).toBe(false);
    expect(canStartMatch([m("n1", "c", "d", null, at(9))], "n1")).toBe(false);
    expect(canStartMatch([], "nope")).toBe(false);
  });
});
