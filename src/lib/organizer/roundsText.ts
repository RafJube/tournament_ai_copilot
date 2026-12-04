import type { EffectiveRound } from "@/domain";

type Labels = { tourPools: string; tourKnockout: string; roundTitle: string };

// "Tour 1 : Poules → Tour 2 : Élimination directe" (the rounds of a plan, in one line)
export function describeRounds(plan: readonly EffectiveRound[], l: Labels): string {
  return plan.map((r) => `${l.roundTitle.replace("{n}", String(r.tour))} : ${r.type === "pools" ? l.tourPools : l.tourKnockout}`).join(" → ");
}
