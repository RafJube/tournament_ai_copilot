import { describe, expect, it } from "vitest";
import { entryConfig, forfeitWinnerScore, maxSets, parseCount, validateEntry } from "./scoreEntry";

const football = entryConfig({ scoring: { type: "score" }, standings: { draw: 1 } });
const basket = entryConfig({ scoring: { type: "score" }, standings: { draw: 0 } });
const sets = entryConfig({ scoring: { type: "sets", sets_to_win: 2 } });
const tracked = entryConfig({ scoring: { type: "sets", sets_to_win: 2, track_set_points: true } });
const s = (scoreA: number | null, scoreB: number | null) => ({ scoreA, scoreB, sets: [] as [number | null, number | null][] });
const withSets = (rows: [number | null, number | null][]) => ({ scoreA: null, scoreB: null, sets: rows });

describe("entryConfig", () => {
  it("reads the sport definition", () => {
    expect(football).toMatchObject({ kind: "score", allowDraw: true });
    expect(basket.allowDraw).toBe(false);
    expect(tracked).toMatchObject({ kind: "sets", trackSetPoints: true, setsToWin: 2, allowDraw: false });
    expect(entryConfig({ scoring: { type: "sets" } }).setsToWin).toBe(2);
    expect(entryConfig({ scoring: { type: "sets", sets_to_win: 3 } }).setsToWin).toBe(3);
    expect(maxSets(entryConfig({ scoring: { type: "sets", sets_to_win: 3 } }))).toBe(5);
  });
});

describe("parseCount", () => {
  it("parses form fields", () => {
    expect(parseCount("")).toBeNull();
    expect(parseCount(" 12 ")).toBe(12);
    expect(parseCount(null)).toBeNull();
    for (const bad of ["-1", "1.5", "abc", "12345", "1e2"]) expect(parseCount(bad)).toBeNaN();
  });
});

describe("validateEntry: score sports", () => {
  it("accepts a result and a draw where the sport allows it", () => {
    expect(validateEntry(football, s(2, 2), true)).toEqual({ ok: true, scoreA: 2, scoreB: 2, sets: null });
  });
  it("refuses a draw when the sport gives no points for it", () => {
    expect(validateEntry(basket, s(15, 15), true)).toEqual({ ok: false, error: "drawNotAllowed" });
    expect(validateEntry(basket, s(15, 15), false)).toMatchObject({ ok: true }); // fine while it is under way
  });
  it("needs both scores to finish; an empty live score is 0-0", () => {
    expect(validateEntry(football, s(1, null), true)).toEqual({ ok: false, error: "scoreRequired" });
    expect(validateEntry(football, s(null, null), false)).toMatchObject({ ok: true, scoreA: 0, scoreB: 0 });
  });
  it("refuses negatives and decimals", () => {
    expect(validateEntry(football, s(-1, 2), true)).toEqual({ ok: false, error: "invalid" });
    expect(validateEntry(football, s(1.5, 2), true)).toEqual({ ok: false, error: "invalid" });
    expect(validateEntry(football, s(Number.NaN, 2), true)).toEqual({ ok: false, error: "invalid" });
  });
});

describe("validateEntry: sets sport without set points", () => {
  it("accepts 2-0 and 2-1, refuses an unfinished or impossible result", () => {
    expect(validateEntry(sets, s(2, 1), true)).toMatchObject({ ok: true, scoreA: 2, scoreB: 1 });
    expect(validateEntry(sets, s(1, 1), true)).toEqual({ ok: false, error: "setsIncomplete" });
    expect(validateEntry(sets, s(2, 2), true)).toEqual({ ok: false, error: "setsMismatch" });
    expect(validateEntry(sets, s(3, 0), true)).toEqual({ ok: false, error: "setsMismatch" });
    expect(validateEntry(sets, s(1, 0), false)).toMatchObject({ ok: true });
  });
});

describe("validateEntry: sets sport with set points", () => {
  it("derives the sets won from the points of each set", () => {
    expect(validateEntry(tracked, withSets([[25, 20], [18, 25], [15, 12]]), true)).toEqual({
      ok: true, scoreA: 2, scoreB: 1, sets: [[25, 20], [18, 25], [15, 12]],
    });
  });
  it("ignores empty rows", () => {
    expect(validateEntry(tracked, withSets([[25, 20], [25, 10], [null, null]]), true)).toMatchObject({ ok: true, scoreA: 2, scoreB: 0 });
  });
  it("refuses a tied set, a half-filled row, an unfinished match, a set after the end", () => {
    expect(validateEntry(tracked, withSets([[25, 25]]), false)).toEqual({ ok: false, error: "setTied" });
    expect(validateEntry(tracked, withSets([[25, null]]), false)).toEqual({ ok: false, error: "invalid" });
    expect(validateEntry(tracked, withSets([[25, 20], [20, 25]]), true)).toEqual({ ok: false, error: "setsIncomplete" });
    expect(validateEntry(tracked, withSets([[25, 20], [25, 10], [25, 5]]), true)).toEqual({ ok: false, error: "setsMismatch" });
    expect(validateEntry(tracked, withSets([[25, 20], [20, 25], [25, 20], [20, 25]]), true)).toEqual({ ok: false, error: "setsMismatch" });
    expect(validateEntry(tracked, withSets([]), true)).toEqual({ ok: false, error: "scoreRequired" });
  });
  it("a live match may have partial sets, or none", () => {
    expect(validateEntry(tracked, withSets([[25, 20]]), false)).toMatchObject({ ok: true, scoreA: 1, scoreB: 0 });
    expect(validateEntry(tracked, withSets([]), false)).toEqual({ ok: true, scoreA: 0, scoreB: 0, sets: null });
  });
});

describe("forfeitWinnerScore", () => {
  it("is the sets needed to win for a sets sport, the target for a sport that has one, otherwise 3", () => {
    expect(forfeitWinnerScore({ scoring: { type: "sets", sets_to_win: 2 } })).toBe(2);
    expect(forfeitWinnerScore({ scoring: { type: "sets", sets_to_win: 3 } })).toBe(3);
    expect(forfeitWinnerScore({ scoring: { type: "sets" } })).toBe(2);
    expect(forfeitWinnerScore({ scoring: { type: "score", points_to_win: 21 } })).toBe(21);
    expect(forfeitWinnerScore({ scoring: { type: "score" } })).toBe(3);
    expect(forfeitWinnerScore({})).toBe(3);
  });
});
