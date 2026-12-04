import { knockoutRoundName, poolLetter, type Source } from "@/domain";
import { ordinal } from "@/lib/format";
import type { Messages } from "@/lib/i18n/fr";

export type SourceLabeler = (source: Source | null) => string;

// Names a team that is not known yet by where it will come from: "2nd Poule A" or "Winner of Semi-finals 1".
// `pools` = the pools in their stored order (by position) with their round; `knockoutRounds` = the rounds that exist in the brackets.
export function makeSourceLabeler(input: {
  pools: readonly { name: string; tour: number }[];
  knockoutRounds: readonly { tour: number; bracket: number; round: number; slot?: number }[];
  t: Messages;
  locale: "fr" | "en";
}): SourceLabeler {
  const { t, locale } = input;
  const f = t.planning.finals;
  // pool name by (round, index in the round)
  const names = new Map<string, string>();
  const counters = new Map<number, number>();
  for (const pool of input.pools) {
    const index = counters.get(pool.tour) ?? 0;
    counters.set(pool.tour, index + 1);
    names.set(`${pool.tour}:${index}`, pool.name);
  }
  const roundName = namer(input.knockoutRounds, t);
  return (source) => {
    if (!source) return f.tbd;
    if (source.k === "rank") {
      const pool = names.get(`${source.tour}:${source.pool}`) ?? (source.tour === 1 ? `${t.planning.poolPrefix} ${poolLetter(source.pool)}` : `${t.planning.poolPrefix} ${poolLetter(source.pool)} · T${source.tour}`);
      return `${ordinal(source.rank, locale)} ${pool}`;
    }
    if (source.k === "best") {
      const rank = ordinal(source.rank, locale);
      return source.nth === 1 ? f.bestFirst.replace("{rank}", rank) : f.bestNth.replace("{n}", ordinal(source.nth, locale)).replace("{rank}", rank);
    }
    // "Winner of Semi-finals 2": numbered among the matches the round really has (a bracket with byes has fewer than 2^n)
    const siblings = input.knockoutRounds.filter((r) => r.tour === source.tour && r.bracket === source.bracket && r.round === source.round && r.slot !== undefined).map((r) => r.slot as number).sort((a, b) => a - b);
    const position = siblings.indexOf(source.slot);
    return f.winnerOf.replace("{round}", roundName(source.tour, source.bracket, source.round)).replace("{n}", String((position >= 0 ? position : source.slot) + 1));
  };
}

// Name of a round of a bracket ("Semi-finals"): it follows from how many rounds the bracket has after it.
function namer(knockoutRounds: readonly { tour: number; bracket: number; round: number; slot?: number }[], t: Messages) {
  const f = t.planning.finals;
  const totalRounds = new Map<string, number>();
  for (const r of knockoutRounds) {
    const key = `${r.tour}:${r.bracket}`;
    totalRounds.set(key, Math.max(totalRounds.get(key) ?? 0, r.round + 1));
  }
  return (tour: number, bracket: number, round: number): string => {
    const total = totalRounds.get(`${tour}:${bracket}`) ?? round + 1;
    const r = knockoutRoundName(2 ** (total - round));
    return r.name === "round_of" ? f.rounds.round_of.replace("{n}", String(r.of)) : f.rounds[r.name];
  };
}

// "Main bracket · Semi-finals" for a bracket match.
export function makeKnockoutLabeler(knockoutRounds: readonly { tour: number; bracket: number; round: number; slot?: number }[], t: Messages) {
  const roundName = namer(knockoutRounds, t);
  return (tour: number, bracket: number, round: number): string => `${bracket === 1 ? t.planning.finals.bracket1 : t.planning.finals.bracket2} · ${roundName(tour, bracket, round)}`;
}
