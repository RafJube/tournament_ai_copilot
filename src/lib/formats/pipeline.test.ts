import { describe, expect, it, vi } from "vitest";
import type { AiResponse } from "@/domain/formatProposals";
import {
  applyWishPriority,
  buildProposalRequest,
  buildStoredResult,
  callFormatWebhook,
  constraintsFrom,
  timeBudget,
  insertErrorKey,
  isWebhookConfigured,
  mergeProposalIntoRules,
  webhookConfigIssue,
  parseLimits,
  storedResultSchema,
  webhookErrorKey,
} from "./pipeline";

const volley = { match_duration_minutes: 45, break_minutes: 15, scoring: { type: "sets", sets_to_win: 2, points_per_set: 25 } };
const limits = { pool_count: { min: 1, max: 8 }, "scoring.sets_to_win": { min: 1, max: 3 }, break_minutes: { min: 5, max: 60 } };
const source = {
  tournament: { name: "Open", capacity: 16, rules: { format: "round_robin", pool_count: 1, break_minutes: 10 }, formatDescription: "4 poules, 5 sets" },
  sport: { slug: "volleyball", name: "Volleyball", defaultRules: volley, ruleLimits: limits },
  fieldCount: 4,
  locale: "fr" as const,
};
const SECRET = "s".repeat(32);

describe("buildProposalRequest", () => {
  it("sends what the organizer fixed about the rounds, and \"I don't know\" as null", () => {
    const r = buildProposalRequest({ ...source, tournament: { ...source.tournament, rules: { break_minutes: 10, rounds: { count: null, list: [] } } } });
    expect(r.tournament.rounds).toEqual({ count: null, list: [] });
  });

  it("carries the form constraints, the sport rules and the wish, and nothing personal", () => {
    const r = buildProposalRequest(source);
    expect(r).toEqual({
      tournament: { name: "Open", capacity: 16, fieldCount: 4, minBreakMinutes: 10, rounds: { count: 1, list: [] }, timeBudgetMinutes: null, startsAt: null, endsAt: null },
      sport: { slug: "volleyball", name: "Volleyball", defaultRules: volley, ruleLimits: limits },
      description: "4 poules, 5 sets",
      locale: "fr",
    });
    expect(Object.keys(r)).toEqual(["tournament", "sport", "description", "locale"]);
  });
  it("uses an empty wish, a zero minimum break and no limit when data is missing or malformed", () => {
    const r = buildProposalRequest({ ...source, tournament: { ...source.tournament, formatDescription: null, rules: {} }, sport: { ...source.sport, ruleLimits: "nope" } });
    expect(r.description).toBe("");
    expect(r.tournament.minBreakMinutes).toBe(0);
    expect(r.sport.ruleLimits).toEqual({});
    expect(parseLimits({ pool_count: { min: 5, max: 1 } })).toEqual({});
  });
});

describe("desired end time", () => {
  it("timeBudget is the minutes between the start and the desired end, or null", () => {
    expect(timeBudget("2027-06-12T07:00:00Z", "2027-06-12T15:00:00Z")).toBe(480);
    expect(timeBudget("2027-06-12T07:00:00Z", null)).toBeNull();
    expect(timeBudget(null, "2027-06-12T15:00:00Z")).toBeNull();
    expect(timeBudget("2027-06-12T07:00:00Z", "2027-06-12T07:00:00Z")).toBeNull();
    expect(timeBudget("2027-06-12T07:00:00Z", "2027-06-12T06:00:00Z")).toBeNull();
  });
  it("goes into the request for the model, and into the constraints checked by the code", () => {
    const r = buildProposalRequest({ ...source, tournament: { ...source.tournament, startsAt: "2027-06-12T07:00:00Z", endsAt: "2027-06-12T15:00:00Z" } });
    expect(r.tournament.timeBudgetMinutes).toBe(480);
    expect(constraintsFrom(r).timeBudgetMinutes).toBe(480);
  });
  it("flags a proposal that takes longer than the time wanted, and lists the ones that fit first", () => {
    // 2 pools of 8 take far longer than 8 pools of 2 on 4 fields: pick a budget between the two
    const request = buildProposalRequest({ ...source, tournament: { ...source.tournament, startsAt: "2027-06-12T07:00:00Z", endsAt: "2027-06-12T12:00:00Z" } });
    const ai: AiResponse = {
      interpreted: { rules: {}, tournament: {}, notes: [] },
      proposals: [
        { title: "Long", summary: "2 poules de 8", rules: { pool_count: 2, match_duration_minutes: 45 }, wish_fit: "alternative", deviations: [] },
        { title: "Court", summary: "8 poules de 2", rules: { pool_count: 8, match_duration_minutes: 20, break_minutes: 5 }, wish_fit: "alternative", deviations: [] },
      ],
    };
    const result = buildStoredResult(ai, request);
    const long = result.accepted.find((p) => p.title === "Long")!;
    const short = result.accepted.find((p) => p.title === "Court")!;
    expect(long.feasibility.budgetMinutes).toBe(300);
    expect(long.feasibility.overrunMinutes).toBeGreaterThan(0);
    expect(long.feasibility.totalMinutes - 300).toBe(long.feasibility.overrunMinutes);
    expect(short.feasibility.overrunMinutes).toBe(0);
    expect(result.accepted[0].title).toBe("Court"); // fits: first, although the model listed it second
  });
  it("without a desired end nothing is flagged and the order is kept", () => {
    const request = buildProposalRequest(source);
    const result = buildStoredResult(goodBody, request);
    expect(result.accepted.every((p) => p.feasibility.budgetMinutes === null && p.feasibility.overrunMinutes === 0)).toBe(true);
    expect(result.accepted[0].title).toBe("Fidèle");
  });
});

const goodBody: AiResponse = {
  interpreted: { rules: { pool_count: 4, scoring: { sets_to_win: 5 } }, tournament: {}, notes: ["4 poules, 5 sets demandés"] },
  proposals: [
    { title: "Fidèle", summary: "4 poules", rules: { pool_count: 4, scoring: { sets_to_win: 5 } }, wish_fit: "partial", deviations: ["3 sets au lieu de 5"] },
    { title: "Court", summary: "2 poules", rules: { pool_count: 2 }, wish_fit: "alternative", deviations: ["moins de poules"] },
    { title: "Doublon après limites", summary: "x", rules: { pool_count: 4, scoring: { sets_to_win: 3 }, match_duration_minutes: 45 }, wish_fit: "alternative", deviations: [] },
  ],
};
const okFetch = (body: unknown, init: { status?: number } = {}) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status: init.status ?? 200, headers: { "Content-Type": "application/json" } })) as unknown as typeof fetch;

describe("callFormatWebhook", () => {
  const request = buildProposalRequest(source);

  it("fails closed without a URL or with a short secret, and sends nothing", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    expect(await callFormatWebhook(request, { url: undefined, secret: SECRET, fetchImpl })).toEqual({ ok: false, reason: "not_configured" });
    expect(await callFormatWebhook(request, { url: "https://n8n.test/x", secret: undefined, fetchImpl })).toEqual({ ok: false, reason: "not_configured" });
    expect(await callFormatWebhook(request, { url: "https://n8n.test/x", secret: "short", fetchImpl })).toEqual({ ok: false, reason: "not_configured" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("posts the request with the secret in a header only, never in the URL or the body", async () => {
    const fetchImpl = okFetch(goodBody);
    const result = await callFormatWebhook(request, { url: "https://n8n.test/webhook/format-proposals", secret: SECRET, fetchImpl });
    expect(result.ok).toBe(true);
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://n8n.test/webhook/format-proposals");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["X-Webhook-Secret"]).toBe(SECRET);
    expect(String(init.body)).not.toContain(SECRET);
    expect(url).not.toContain(SECRET);
  });

  it.each([
    ["HTTP 500", () => okFetch({ message: "boom" }, { status: 500 }), "bad_status"],
    ["HTTP 403", () => okFetch({}, { status: 403 }), "bad_status"],
    ["workflow reports invalid output", () => okFetch({ error: "invalid_output" }), "invalid_output"],
    ["answer that does not match the schema", () => okFetch({ interpreted: {}, proposals: "x" }), "invalid_response"],
    ["unknown rule key from the model", () => okFetch({ ...goodBody, proposals: [{ ...goodBody.proposals[0], rules: { format: "knockout" } }] }), "invalid_response"],
    ["not JSON", () => vi.fn(async () => new Response("<html>", { status: 200 })) as unknown as typeof fetch, "invalid_response"],
    ["network error", () => vi.fn(async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch, "unreachable"],
  ])("reports %s", async (_label, makeFetch, reason) => {
    const r = await callFormatWebhook(request, { url: "https://n8n.test/x", secret: SECRET, fetchImpl: makeFetch() });
    expect(r).toMatchObject({ ok: false, reason });
  });

  it("tells when the model omitted its interpretation, so the screen does not claim that nothing was understood", async () => {
    const withRules = await callFormatWebhook(request, { url: "https://n8n.test/x", secret: SECRET, fetchImpl: okFetch(goodBody) });
    expect(withRules).toMatchObject({ ok: true, interpretationOmitted: false });
    const { interpreted: _omit, ...withoutInterpretation } = goodBody;
    void _omit;
    const omitted = await callFormatWebhook(request, { url: "https://n8n.test/x", secret: SECRET, fetchImpl: okFetch(withoutInterpretation) });
    expect(omitted).toMatchObject({ ok: true, interpretationOmitted: true });
    const partial = await callFormatWebhook(request, { url: "https://n8n.test/x", secret: SECRET, fetchImpl: okFetch({ ...goodBody, interpreted: { notes: ["x"] } }) });
    expect(partial).toMatchObject({ ok: true, interpretationOmitted: true });
  });

  it("says which field of the answer was refused, without echoing its content", async () => {
    const bad = { ...goodBody, proposals: [{ ...goodBody.proposals[0], rules: { format: "SECRET-LOOKING-VALUE" } }] };
    const r = await callFormatWebhook(request, { url: "https://n8n.test/x", secret: SECRET, fetchImpl: okFetch(bad) });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.detail).toContain("proposals.0.rules");
    expect(r.detail).not.toContain("SECRET-LOOKING-VALUE");
    expect((r.detail ?? "").length).toBeLessThanOrEqual(300);
  });
});

describe("isWebhookConfigured", () => {
  it("needs a URL and a secret of at least 32 characters", () => {
    expect(isWebhookConfigured({ url: "https://n8n.test/x", secret: SECRET })).toBe(true);
    expect(isWebhookConfigured({ url: "", secret: SECRET })).toBe(false);
    expect(isWebhookConfigured({ url: undefined, secret: SECRET })).toBe(false);
    expect(isWebhookConfigured({ url: "https://n8n.test/x", secret: "s".repeat(31) })).toBe(false);
    expect(isWebhookConfigured({ url: "https://n8n.test/x", secret: undefined })).toBe(false);
  });
});

describe("webhookConfigIssue", () => {
  it("names the missing setting, never its value", () => {
    expect(webhookConfigIssue({ url: "https://n8n.test/x", secret: SECRET })).toBeNull();
    expect(webhookConfigIssue({ url: undefined, secret: SECRET })).toBe("url");
    expect(webhookConfigIssue({ url: "", secret: SECRET })).toBe("url");
    expect(webhookConfigIssue({ url: "https://n8n.test/x", secret: undefined })).toBe("secret");
    expect(webhookConfigIssue({ url: "https://n8n.test/x", secret: "s".repeat(31) })).toBe("secret");
    // both missing: the URL is reported first, the secret next time
    expect(webhookConfigIssue({ url: undefined, secret: undefined })).toBe("url");
  });
});

describe("buildStoredResult", () => {
  const request = buildProposalRequest(source);

  it("keeps only proposals that pass the code, brought back inside the limits, and says what was adjusted", () => {
    const stored = buildStoredResult(goodBody, request);
    // the 3rd proposal ends up identical to the 1st once brought back inside the limits: shown once
    expect(stored.accepted.map((a) => a.title)).toEqual(["Fidèle", "Court"]);
    expect(stored.duplicates).toBe(1);
    const faithful = stored.accepted[0];
    expect(faithful.overrides.scoring?.sets_to_win).toBe(3); // 5 asked, limit 3
    expect(faithful.adjustments).toContainEqual({ key: "scoring.sets_to_win", from: 5, to: 3, reason: "sport_limit" });
    expect(faithful.feasibility.matchCount).toBe(24);
    // the wish outside the limits is flagged for the organizer
    expect(stored.interpreted_violations).toEqual([{ key: "scoring.sets_to_win", value: 5, min: 1, max: 3 }]);
  });

  it("drops duplicates and counts rejected proposals", () => {
    const body: AiResponse = { ...goodBody, proposals: [goodBody.proposals[2], { ...goodBody.proposals[2], title: "Même chose" }] };
    const stored = buildStoredResult(body, request);
    expect(stored.accepted).toHaveLength(1);
    expect(stored.duplicates).toBe(1);
    const tiny = buildStoredResult(goodBody, { ...request, tournament: { ...request.tournament, capacity: 1 } });
    expect(tiny.accepted).toEqual([]);
    expect(tiny.accepted).toEqual([]);
    expect(tiny.rejected_count).toBe(3);
  });

  it("produces data that the stored schema accepts after a JSON round trip", () => {
    const stored = buildStoredResult(goodBody, request);
    expect(storedResultSchema.safeParse(JSON.parse(JSON.stringify(stored))).success).toBe(true);
    expect(buildStoredResult(goodBody, request, { interpretationOmitted: true }).interpretation_omitted).toBe(true);
    expect(stored.interpretation_omitted).toBe(false);
    expect(storedResultSchema.safeParse({ accepted: "x" }).success).toBe(false);
  });
});

describe("mergeProposalIntoRules", () => {
  it("replaces the proposal's settings and keeps the other rules", () => {
    const merged = mergeProposalIntoRules({ format: "round_robin", pool_count: 1, break_minutes: 10 }, { pool_count: 4, break_minutes: 15 });
    expect(merged).toEqual({ format: "round_robin", pool_count: 4, break_minutes: 15 });
  });
  it("merges scoring one level deep", () => {
    const merged = mergeProposalIntoRules({ scoring: { type: "sets", points_per_set: 21 } }, { scoring: { sets_to_win: 3 } });
    expect(merged.scoring).toEqual({ type: "sets", points_per_set: 21, sets_to_win: 3 });
  });
  it("tolerates missing or broken current rules and does not mutate them", () => {
    expect(mergeProposalIntoRules(null, { pool_count: 2 })).toEqual({ pool_count: 2 });
    expect(mergeProposalIntoRules([], { pool_count: 2 })).toEqual({ pool_count: 2 });
    const current = { scoring: { type: "sets" } };
    mergeProposalIntoRules(current, { scoring: { sets_to_win: 3 } });
    expect(current).toEqual({ scoring: { type: "sets" } });
  });
});

describe("error keys", () => {
  it("maps webhook failures and the quota trigger", () => {
    expect(webhookErrorKey("not_configured")).toBe("notConfigured");
    expect(webhookErrorKey("unreachable")).toBe("unreachable");
    expect(webhookErrorKey("bad_status")).toBe("unreachable");
    expect(webhookErrorKey("invalid_output")).toBe("badOutput");
    expect(webhookErrorKey("invalid_response")).toBe("badOutput");
    expect(insertErrorKey({ message: "ai_quota_reached" })).toBe("quota");
    expect(insertErrorKey({ message: "other" })).toBe("generic");
  });
});

describe("the description wins over the fields (applyWishPriority)", () => {
  const base = buildProposalRequest({ ...source, tournament: { ...source.tournament, startsAt: "2027-06-12T07:00:00Z", endsAt: "2027-06-12T15:00:00Z", rules: { break_minutes: 10, rounds: { count: 1, list: [] } } } });
  const interpreted = (tournament: AiResponse["interpreted"]["tournament"], rules: AiResponse["interpreted"]["rules"] = {}): AiResponse["interpreted"] => ({ rules, tournament, notes: [] });

  it("uses the number of teams the description states, and says the field is corrected", () => {
    const { request, corrections } = applyWishPriority(base, interpreted({ capacity: 24 }));
    expect(request.tournament.capacity).toBe(24);
    expect(corrections).toEqual([{ field: "capacity", from: base.tournament.capacity, to: 24 }]);
  });
  it("uses the start and the end the description states, and the time available follows", () => {
    const { request, corrections } = applyWishPriority(base, interpreted({ starts_at: "2027-06-12T10:00", ends_at: "2027-06-12T18:00" }));
    expect(request.tournament.startsAt).toBe("2027-06-12T10:00");
    expect(request.tournament.timeBudgetMinutes).toBe(8 * 60);
    expect(corrections.map((c) => c.field)).toEqual(["starts_at", "ends_at"]);
  });
  it("ignores an end that is not after the start (the fields stay)", () => {
    const { request, corrections } = applyWishPriority(base, interpreted({ starts_at: "2027-06-12T20:00" }));
    expect(request.tournament.startsAt).toBe(base.tournament.startsAt);
    expect(corrections).toEqual([]);
  });
  it("ignores a date it cannot read", () => {
    expect(applyWishPriority(base, interpreted({ starts_at: "2027-02-31T10:00" })).corrections).toEqual([]);
  });
  it("lets the rounds of the description win over the rounds of the fields, keeping the fields where it says nothing", () => {
    const fields = buildProposalRequest({ ...source, tournament: { ...source.tournament, rules: { break_minutes: 10, rounds: { count: 1, list: [{ type: "pools", qualifiers: 3 }] } } } });
    const { request, corrections } = applyWishPriority(fields, interpreted({}, { rounds: { count: 2, list: [{}, { type: "knockout", size: 8 }] } }));
    expect(request.tournament.rounds?.count).toBe(2);
    expect(request.tournament.rounds?.list[0]).toMatchObject({ type: "pools", qualifiers: 3 }); // kept: the description did not say
    expect(request.tournament.rounds?.list[1]).toMatchObject({ type: "knockout", size: 8 });
    expect(corrections.map((c) => c.field)).toEqual(["rounds"]);
  });
  it("changes nothing when the description says nothing", () => {
    const { request, corrections } = applyWishPriority(base, interpreted({}));
    expect(request).toEqual(base);
    expect(corrections).toEqual([]);
  });
  it("computes the stored proposals with what the description states (24 teams, not the field's)", () => {
    const ai: AiResponse = { interpreted: interpreted({ capacity: 24 }), proposals: [{ title: "T", summary: "S", rules: { pool_count: 4 }, wish_fit: "full", deviations: [] }] };
    const stored = buildStoredResult(ai, base);
    expect(stored.accepted[0].feasibility.teams).toBe(24);
  });
});

describe("callFormatWebhook: why an answer was refused (admin detail)", () => {
  it("passes the reason, the length and the end of a model output that could not be read", async () => {
    const result = await callFormatWebhook(buildProposalRequest(source), { url: "https://n8n.example/webhook/x", secret: SECRET, fetchImpl: (async () =>
      new Response(JSON.stringify({ error: "invalid_output", reason: "truncated", length: 1800, end: 'ds":["a"],"deviat' }), { status: 200 })) as unknown as typeof fetch });
    expect(result).toMatchObject({ ok: false, reason: "invalid_output" });
    if (!result.ok) expect(result.detail).toContain("truncated, 1800 characters, ends with:");
  });
  it("keeps the short message when the workflow gives no reason (an older Parse node)", async () => {
    const result = await callFormatWebhook(buildProposalRequest(source), { url: "https://n8n.example/webhook/x", secret: SECRET, fetchImpl: (async () =>
      new Response(JSON.stringify({ error: "invalid_output" }), { status: 200 })) as unknown as typeof fetch });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.detail).toBe("the workflow could not read the model output as JSON");
  });
});
