import { scoringProfile, type ScoreKind } from "./sportDefinition";
import type { SetScore } from "./standings";

// Validation of the result of a match entered by an organizer, from the SPORT'S DEFINITION only (no sport in code):
//   scoring.type "score": goals/points of each side. A draw is allowed only if the sport gives points for a draw
//     (standings.draw > 0): in basketball 3x3 (draw = 0) someone must win.
//   scoring.type "sets": the sets won; sets_to_win decides the match (default 2). With scoring.track_set_points the
//     organizer enters the points of each set and the sets won are DERIVED from them (they cannot disagree).
// Not checked on purpose: the points needed to win a set (25, 21 with two points ahead...): rules vary too much.
// While a match is under way (`finish` false) the score may be partial; to finish it the result must be complete.

export type EntryConfig = { kind: ScoreKind; trackSetPoints: boolean; setsToWin: number; allowDraw: boolean };
export type EntryInput = { scoreA: number | null; scoreB: number | null; sets: readonly (readonly [number | null, number | null])[] };
export type EntryError = "invalid" | "scoreRequired" | "drawNotAllowed" | "setTied" | "setsIncomplete" | "setsMismatch";
export type EntryResult =
  | { ok: true; scoreA: number; scoreB: number; sets: SetScore[] | null }
  | { ok: false; error: EntryError };

export function entryConfig(rules: { scoring?: unknown; standings?: { draw?: number } }): EntryConfig {
  const profile = scoringProfile(rules);
  const scoring = (typeof rules.scoring === "object" && rules.scoring !== null ? rules.scoring : {}) as Record<string, unknown>;
  const setsToWin = typeof scoring.sets_to_win === "number" && Number.isInteger(scoring.sets_to_win) && scoring.sets_to_win >= 1 ? scoring.sets_to_win : 2;
  return { ...profile, setsToWin, allowDraw: profile.kind === "score" && (rules.standings?.draw ?? 0) > 0 };
}

// number of set rows the form offers (best of 2n-1)
export const maxSets = (cfg: EntryConfig) => 2 * cfg.setsToWin - 1;

// "" -> null (empty field), "12" -> 12, anything else -> NaN (invalid)
export function parseCount(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (text === "") return null;
  return /^\d{1,4}$/.test(text) ? Number(text) : Number.NaN;
}

const isCount = (n: number | null): n is number => n !== null && Number.isInteger(n) && n >= 0;

export function validateEntry(cfg: EntryConfig, input: EntryInput, finish: boolean): EntryResult {
  if (cfg.kind === "sets" && cfg.trackSetPoints) return validateTracked(cfg, input, finish);

  const { scoreA, scoreB } = input;
  if ((scoreA !== null && !isCount(scoreA)) || (scoreB !== null && !isCount(scoreB))) return { ok: false, error: "invalid" };
  if (scoreA === null || scoreB === null) {
    if (scoreA === null && scoreB === null && !finish) return { ok: true, scoreA: 0, scoreB: 0, sets: null };
    return { ok: false, error: "scoreRequired" };
  }
  if (cfg.kind === "sets") {
    if (scoreA > cfg.setsToWin || scoreB > cfg.setsToWin || (scoreA === cfg.setsToWin && scoreB === cfg.setsToWin)) return { ok: false, error: "setsMismatch" };
    if (finish && Math.max(scoreA, scoreB) !== cfg.setsToWin) return { ok: false, error: "setsIncomplete" };
  } else if (finish && scoreA === scoreB && !cfg.allowDraw) {
    return { ok: false, error: "drawNotAllowed" };
  }
  return { ok: true, scoreA, scoreB, sets: null };
}

function validateTracked(cfg: EntryConfig, input: EntryInput, finish: boolean): EntryResult {
  const sets: SetScore[] = [];
  for (const [a, b] of input.sets) {
    if (a === null && b === null) continue; // empty row
    if (!isCount(a) || !isCount(b)) return { ok: false, error: "invalid" };
    if (a === b) return { ok: false, error: "setTied" };
    sets.push([a, b]);
  }
  if (sets.length > maxSets(cfg)) return { ok: false, error: "setsMismatch" };
  const wonA = sets.filter(([a, b]) => a > b).length;
  const wonB = sets.length - wonA;
  if (wonA > cfg.setsToWin || wonB > cfg.setsToWin) return { ok: false, error: "setsMismatch" };
  // a set played after the match was decided is a mistake
  if (wonA === cfg.setsToWin && wonB === cfg.setsToWin) return { ok: false, error: "setsMismatch" };
  if (finish) {
    if (sets.length === 0) return { ok: false, error: "scoreRequired" };
    if (Math.max(wonA, wonB) !== cfg.setsToWin) return { ok: false, error: "setsIncomplete" };
  }
  return { ok: true, scoreA: wonA, scoreB: wonB, sets: sets.length > 0 ? sets : null };
}

// Score given to the OPPONENT of a team that forfeits (the forfeiting team gets 0), from the sport's definition:
// a sets sport -> the sets needed to win the match; a score sport -> scoring.points_to_win when the sport has one
// (e.g. 21 in 3x3 basketball), otherwise 3 (the usual 3-0 default of forfeits).
export function forfeitWinnerScore(rules: { scoring?: unknown; standings?: { draw?: number } }): number {
  const cfg = entryConfig(rules);
  if (cfg.kind === "sets") return cfg.setsToWin;
  const scoring = (typeof rules.scoring === "object" && rules.scoring !== null ? rules.scoring : {}) as Record<string, unknown>;
  const target = scoring.points_to_win;
  return typeof target === "number" && Number.isInteger(target) && target >= 1 && target <= 999 ? target : 3;
}
