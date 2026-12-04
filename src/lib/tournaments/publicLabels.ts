import type { Messages } from "@/lib/i18n/fr";
import { makeKnockoutLabeler, makeSourceLabeler } from "@/lib/sourceLabel";
import type { PublicTournament } from "@/lib/tournaments/public";

// Names of the teams not known yet ("2nd Poule A") and of the bracket rounds ("Main bracket · Semi-finals") for a public tournament.
export function publicLabelers(tournament: PublicTournament, t: Messages, locale: "fr" | "en") {
  const knockoutRounds = tournament.matches
    .filter((m) => m.stage === "knockout" && m.bracket && m.roundNo !== null)
    .map((m) => ({ tour: m.tour, bracket: m.bracket as number, round: m.roundNo as number, slot: m.slot ?? 0 }));
  const source = makeSourceLabeler({ pools: tournament.pools.map((p) => ({ name: p.name, tour: p.tour })), knockoutRounds, t, locale });
  const knockout = makeKnockoutLabeler(knockoutRounds, t);
  // the name of a team of a match, or where it will come from
  const teamA = (m: PublicTournament["matches"][number]) => m.teamA || source(m.sourceA);
  const teamB = (m: PublicTournament["matches"][number]) => m.teamB || source(m.sourceB);
  const roundLabel = (m: PublicTournament["matches"][number]) => (m.stage === "knockout" && m.bracket && m.roundNo !== null ? knockout(m.tour, m.bracket, m.roundNo) : undefined);
  return { source, teamA, teamB, roundLabel };
}
