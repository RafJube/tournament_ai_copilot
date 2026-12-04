import { describe, expect, it } from "vitest";
import { resolveRules } from "@/domain/rules";
import {
  buildInitialRules,
  canEditTournament,
  createTournamentSchema,
  makeSlug,
  randomSuffix,
  settingsSchema,
  slugify,
  tournamentErrorKey,
  updateErrorKey,
  updateTournamentSchema,
} from "./schemas";

const valid = {
  disciplineId: "00000000-0000-0000-0000-00000000d001",
  name: "  Open d'été ",
  startsAt: "2027-06-12T09:00",
  venue: "Gymnase municipal",
  fieldCount: "4",
  capacity: "16",
  breakMinutes: "10",
  formatDescription: "2 poules de 4, matchs en 2 sets",
};

describe("createTournamentSchema", () => {
  it("parses form strings: trims, coerces numbers, reads the start time as venue time", () => {
    const r = createTournamentSchema.parse(valid);
    expect(r.name).toBe("Open d'été");
    expect(r.fieldCount).toBe(4);
    expect(r.capacity).toBe(16);
    expect(r.breakMinutes).toBe(10);
    expect(r.startsAt.toISOString()).toBe("2027-06-12T07:00:00.000Z"); // 09:00 Europe/Paris (summer, UTC+2)
  });

  it("accepts the seed discipline ids (non-RFC uuids)", () => {
    expect(createTournamentSchema.safeParse(valid).success).toBe(true);
  });

  it("treats empty optional fields as missing", () => {
    const r = createTournamentSchema.parse({ ...valid, venue: "  ", formatDescription: "" });
    expect(r.venue).toBeUndefined();
    expect(r.formatDescription).toBeUndefined();
  });

  it.each([
    ["empty name", { name: "   " }],
    ["name too long", { name: "x".repeat(121) }],
    ["bad discipline id", { disciplineId: "volleyball" }],
    ["malformed date", { startsAt: "12/06/2027" }],
    ["impossible date", { startsAt: "2027-02-31T09:00" }],
    ["no field", { fieldCount: "0" }],
    ["too many fields", { fieldCount: "21" }],
    ["fractional fields", { fieldCount: "2.5" }],
    ["not a number", { capacity: "abc" }],
    ["capacity 1", { capacity: "1" }],
    ["capacity over the DB limit", { capacity: "1001" }],
    ["negative break", { breakMinutes: "-1" }],
    ["break over 4 hours", { breakMinutes: "241" }],
    ["description too long", { formatDescription: "x".repeat(2001) }],
    ["venue too long", { venue: "x".repeat(201) }],
  ])("rejects %s", (_label, override) => {
    expect(createTournamentSchema.safeParse({ ...valid, ...override }).success).toBe(false);
  });
});

describe("settingsSchema", () => {
  const id = "00000000-0000-0000-0000-00000000b001";
  it("reads the checkbox value", () => {
    expect(settingsSchema.parse({ tournamentId: id, status: "open", isPublic: "on" }).isPublic).toBe(true);
    expect(settingsSchema.parse({ tournamentId: id, status: "draft", isPublic: undefined }).isPublic).toBe(false);
  });
  it("rejects unknown statuses", () => {
    expect(settingsSchema.safeParse({ tournamentId: id, status: "hacked" }).success).toBe(false);
  });
});

describe("slugify / makeSlug", () => {
  it("builds a safe ascii slug", () => {
    expect(slugify("Le Hackathon du Filet")).toBe("le-hackathon-du-filet");
    expect(slugify("Open d'été — Édition #2!")).toBe("open-d-ete-edition-2");
  });
  it("falls back when nothing usable remains", () => {
    expect(slugify("!!!")).toBe("tournoi");
    expect(slugify("日本語")).toBe("tournoi");
  });
  it("neutralises hostile input", () => {
    expect(slugify("../../etc/passwd<script>")).toBe("etc-passwd-script");
  });
  it("stays within the 60 characters the n8n workflow accepts, and the DB format", () => {
    const slug = makeSlug("x".repeat(300), randomSuffix());
    expect(slug.length).toBeLessThanOrEqual(60);
    expect(slug).toMatch(/^[a-z0-9-]+$/);
    expect(makeSlug("Ab--", "k3x9")).toBe("ab-k3x9");
  });
  it("random suffixes use the allowed alphabet and differ", () => {
    const a = randomSuffix();
    expect(a).toMatch(/^[a-z0-9]{4}$/);
    expect(new Set(Array.from({ length: 20 }, () => randomSuffix(6))).size).toBeGreaterThan(15);
  });
});

describe("buildInitialRules", () => {
  it("produces rules the engine accepts once merged with the sport defaults", () => {
    const defaults = { match_duration_minutes: 20, break_minutes: 10, scoring: { type: "score" } };
    const rules = resolveRules(defaults, buildInitialRules(5));
    expect(rules.break_minutes).toBe(5); // the organizer's value wins over the sport default
    expect(rules.pool_count).toBe(1);
    expect(rules.match_duration_minutes).toBe(20);
  });
  it("fits the DB size limit", () => {
    expect(JSON.stringify(buildInitialRules(240)).length).toBeLessThan(4000);
  });
});

describe("tournamentErrorKey", () => {
  it("recognises the quota trigger", () => {
    expect(tournamentErrorKey({ code: "23514", message: "tournament_quota_reached" })).toBe("quota");
    expect(tournamentErrorKey({ code: "23514", message: "new row violates check constraint" })).toBe("generic");
    expect(tournamentErrorKey({})).toBe("generic");
  });
});

describe("desired end time", () => {
  it("is optional: absent or empty means no wish", () => {
    expect(createTournamentSchema.parse({ ...valid }).endsAt).toBeUndefined();
    expect(createTournamentSchema.parse({ ...valid, endsAt: "" }).endsAt).toBeUndefined();
  });
  it("is read in venue time, like the start", () => {
    const r = createTournamentSchema.parse({ ...valid, endsAt: "2027-06-12T17:00" });
    expect(r.endsAt?.toISOString()).toBe("2027-06-12T15:00:00.000Z");
  });
  it("must be after the start and well formed", () => {
    expect(createTournamentSchema.safeParse({ ...valid, endsAt: "2027-06-12T08:00" }).success).toBe(false);
    expect(createTournamentSchema.safeParse({ ...valid, endsAt: "2027-06-12T09:00" }).success).toBe(false);
    expect(createTournamentSchema.safeParse({ ...valid, endsAt: "demain" }).success).toBe(false);
  });
  it("applies to the edit form too", () => {
    const tournamentId = "00000000-0000-0000-0000-00000000b001";
    const { fieldCount: _f, ...rest } = valid;
    void _f;
    expect(updateTournamentSchema.safeParse({ ...rest, tournamentId, endsAt: "2027-06-12T17:00" }).success).toBe(true);
    expect(updateTournamentSchema.safeParse({ ...rest, tournamentId, endsAt: "2027-06-12T08:00" }).success).toBe(false);
  });
});

describe("updateTournamentSchema", () => {
  const tournamentId = "00000000-0000-0000-0000-00000000b001";
  const { fieldCount: _unused, ...withoutFields } = valid;
  void _unused;

  it("accepts the creation parameters without the number of fields, plus the tournament id", () => {
    const r = updateTournamentSchema.parse({ ...withoutFields, tournamentId });
    expect(r.name).toBe("Open d'été");
    expect(r.capacity).toBe(16);
    expect(r.startsAt.toISOString()).toBe("2027-06-12T07:00:00.000Z");
    expect("fieldCount" in r).toBe(false);
  });
  it("still applies every creation limit", () => {
    expect(updateTournamentSchema.safeParse({ ...withoutFields, tournamentId, capacity: "1" }).success).toBe(false);
    expect(updateTournamentSchema.safeParse({ ...withoutFields, tournamentId, name: "" }).success).toBe(false);
    expect(updateTournamentSchema.safeParse({ ...withoutFields, tournamentId: "nope" }).success).toBe(false);
    expect(updateTournamentSchema.safeParse(withoutFields).success).toBe(false);
  });
});

describe("updateErrorKey", () => {
  it("recognises the database guards", () => {
    expect(updateErrorKey({ code: "23514", message: "capacity_below_accepted" })).toBe("capacityBelowAccepted");
    expect(updateErrorKey({ code: "42501", message: "forbidden_change" })).toBe("sportLocked");
    expect(updateErrorKey({ message: "boom" })).toBe("generic");
  });
});

describe("canEditTournament", () => {
  it("lets an organizer edit a draft or an open tournament, not one that has started", () => {
    for (const status of ["draft", "open"]) expect(canEditTournament(status, false)).toBe(true);
    for (const status of ["running", "done"]) expect(canEditTournament(status, false)).toBe(false);
  });
  it("lets the platform admin edit at any status", () => {
    for (const status of ["draft", "open", "running", "done"]) expect(canEditTournament(status, true)).toBe(true);
  });
});
