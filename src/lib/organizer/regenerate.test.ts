import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { planRegeneration } from "./regenerate";
import type { PlanningContext } from "./load";

const at = (h: number, m = 0) => new Date(Date.UTC(2027, 5, 12, h, m)).toISOString();
type Row = PlanningContext["matches"][number];
const row = (id: string, a: string, b: string, field: string, start: string, end: string, status: Row["status"] = "scheduled", extra: Partial<Row> = {}): Row =>
  ({ id, pool_id: "p", field_id: field, team_a: a, team_b: b, starts_at: start, ends_at: end, status, ...extra });

const planning = (matches: Row[]): PlanningContext =>
  ({
    supabase: {} as never,
    tournament: { id: "t", name: "T", slug: "t", startsAt: at(9), rules: { match_duration_minutes: 15, break_minutes: 5, pool_count: 1 }, disciplineRules: { match_duration_minutes: 15, break_minutes: 5 }, sportName: "S", capacity: 8 },
    pools: [{ id: "p", name: "A", position: 0 }],
    teams: [],
    fields: [{ id: "f1", name: "F1", is_available: true }, { id: "f2", name: "F2", is_available: true }],
    matches,
  }) as unknown as PlanningContext;

describe("planRegeneration", () => {
  const now = new Date(at(9, 50));

  it("a forfeit frees slots: the remaining matches move up and the end comes earlier", () => {
    // a live match 9:40-9:55; to play: a forfeited one (done, ignored) and three matches one after the other on f1
    const rows = [
      row("live", "a", "b", "f1", at(9, 40), at(9, 55), "in_progress"),
      row("forf", "c", "d", "f2", at(10, 0), at(10, 15), "done", { forfeit_team_id: "c" }),
      row("m1", "e", "f", "f1", at(10, 0), at(10, 15)),
      row("m2", "g", "h", "f1", at(10, 20), at(10, 35)),
      row("m3", "i", "j", "f1", at(10, 40), at(10, 55)),
    ];
    const plan = planRegeneration(planning(rows), { now });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.endBefore).toEqual(new Date(at(10, 55)));
    expect(plan.endAfter!.getTime()).toBeLessThan(new Date(at(10, 55)).getTime()); // time gained
    expect(plan.items.length).toBeGreaterThan(0);
  });

  it("a stretched duration (left by a delay) is brought back to the sport's duration, which frees the field", () => {
    const rows = [
      row("live", "a", "b", "f1", at(9, 40), at(9, 55), "in_progress"),
      row("long", "c", "d", "f2", at(10, 0), at(13, 35)), // 3 h 35 instead of 15 minutes
      row("m1", "e", "f", "f1", at(10, 0), at(10, 15)),
      row("m2", "g", "h", "f1", at(10, 20), at(10, 35)),
    ];
    const plan = planRegeneration(planning(rows), { now });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const long = plan.items.find((i) => i.match_id === "long")!;
    expect(new Date(long.ends_at).getTime() - new Date(long.starts_at).getTime()).toBe(15 * 60_000);
    expect(plan.endAfter!.getTime()).toBeLessThan(new Date(at(13, 35)).getTime());
  });

  it("restored matches are always returned, on a field, with the sport's duration", () => {
    const rows = [
      row("live", "a", "b", "f1", at(9, 40), at(9, 55), "in_progress"),
      row("back", "c", "d", "f2", at(10, 0), at(13, 35), "done", { forfeit_team_id: "c" }),
    ];
    const plan = planRegeneration(planning(rows), { now, restoreMatchIds: new Set(["back"]) });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const back = plan.items.find((i) => i.match_id === "back")!;
    expect(back.field_id).not.toBeNull();
    expect(new Date(back.ends_at).getTime() - new Date(back.starts_at).getTime()).toBe(15 * 60_000);
  });

  it("nothing to play: no items", () => {
    const plan = planRegeneration(planning([row("done", "a", "b", "f1", at(9), at(9, 15), "done")]), { now });
    expect(plan).toMatchObject({ ok: true, items: [] });
  });
});
