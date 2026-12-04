import { describe, expect, it } from "vitest";
import { parseRoundsForm } from "./roundsForm";

const form = (values: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(values)) f.set(k, v); return f; };

describe("parseRoundsForm", () => {
  it("keeps the current rounds when the form does not carry them", () => {
    expect(parseRoundsForm(form({}), 4)).toEqual({ ok: "absent" });
  });
  it("'I don't know' leaves everything to the AI", () => {
    expect(parseRoundsForm(form({ roundsCount: "auto" }), 4)).toEqual({ ok: true, rounds: { count: null, list: [] } });
  });
  it("reads pools then a bracket with its qualifiers", () => {
    const r = parseRoundsForm(form({ roundsCount: "2", round1Type: "pools", round1Qualifiers: "2", round2Type: "knockout", round2Brackets: "2" }), 4);
    expect(r).toEqual({ ok: true, rounds: { count: 2, list: [{ type: "pools", pools: null, qualifiers: 2, brackets: null, size: null }, { type: "knockout", pools: null, qualifiers: null, brackets: 2, size: null }] } });
  });
  it("keeps 'I don't know' per field (empty / auto)", () => {
    const r = parseRoundsForm(form({ roundsCount: "2", round1Qualifiers: "", round2Type: "auto" }), 4);
    expect(r).toEqual({ ok: true, rounds: { count: 2, list: [{ type: "pools", pools: null, qualifiers: null, brackets: null, size: null }, { type: null, pools: null, qualifiers: null, brackets: null, size: null }] } });
  });
  it("reads the size of a bracket (1/4 = 8 teams) and refuses a size that is not a power of two", () => {
    const ok = parseRoundsForm(form({ roundsCount: "2", round2Type: "knockout", round2Size: "8" }), 4);
    expect(ok.ok).toBe(true);
    if (ok.ok === true) expect(ok.rounds.list[1].size).toBe(8);
    expect(parseRoundsForm(form({ roundsCount: "2", round2Type: "knockout", round2Size: "6" }), 4)).toEqual({ ok: false });
    expect(parseRoundsForm(form({ roundsCount: "2", round2Type: "knockout", round2Size: "auto" }), 4)).toMatchObject({ ok: true });
  });
  it("refuses a bracket before the last round, and out-of-range values", () => {
    expect(parseRoundsForm(form({ roundsCount: "3", round2Type: "knockout" }), 4)).toEqual({ ok: false });
    expect(parseRoundsForm(form({ roundsCount: "9" }), 4)).toEqual({ ok: false });
    expect(parseRoundsForm(form({ roundsCount: "2", round1Qualifiers: "0" }), 4)).toEqual({ ok: false });
  });
});
