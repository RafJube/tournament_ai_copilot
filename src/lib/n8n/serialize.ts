import { DISPLAY_TIME_ZONE, formatDate, formatTime } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import { en } from "@/lib/i18n/en";
import { fr } from "@/lib/i18n/fr";
import { publicLabelers } from "@/lib/tournaments/publicLabels";
import { computePoolGroups, computeTournamentRanking, stageLabel } from "@/lib/tournaments/ranking";
import type { PublicTournament, PublicTournamentSummary } from "@/lib/tournaments/public";

// Response shapes of the n8n API. Everything here is already public data; times are pre-formatted in the
// venue time zone so the AI never has to convert or compute them.

// "Les Mouettes" ~ "mouettes" ~ "MOUETTES" ~ "Mouëttes": case, accents and extra spaces are ignored.
export function normalizeName(value: string): string {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

export function serializeTournamentList(list: PublicTournamentSummary[], locale: Locale) {
  return {
    timezone: DISPLAY_TIME_ZONE,
    tournaments: list.map((t) => ({
      slug: t.slug,
      name: t.name,
      date: formatDate(t.startsAt, locale),
      startsAt: t.startsAt,
      venue: t.venue,
    })),
  };
}

function tournamentHeader(t: PublicTournament, locale: Locale) {
  return {
    slug: t.slug,
    name: t.name,
    discipline: t.discipline,
    status: t.status,
    date: formatDate(t.startsAt, locale),
    venue: t.venue,
    timezone: DISPLAY_TIME_ZONE,
  };
}

// Who won the match (null: not finished, a draw, or a team not known yet). A forfeit gives the win to the other team.
function winnerOf(m: PublicTournament["matches"][number]): string | null {
  if (m.status !== "done") return null;
  if (m.forfeitTeamId) return m.forfeitTeamId === m.teamAId ? m.teamB || null : m.teamA || null;
  if (m.scoreA === null || m.scoreB === null || m.scoreA === m.scoreB) return null;
  return (m.scoreA > m.scoreB ? m.teamA : m.teamB) || null;
}

// The outcome of the tournament, from the same code as the public ranking: the champion only once the final is played (null before: the
// assistant must say it is not decided), the runner-up, the consolation champion, and the ranking (how far each team went).
function outcome(t: PublicTournament, locale: Locale) {
  const messages = locale === "en" ? en : fr;
  const ranking = computeTournamentRanking(t, computePoolGroups(t));
  const stage = (kind: string, bracket: number) => ranking.find((r) => r.stage.kind === kind && "bracket" in r.stage && r.stage.bracket === bracket)?.teamName ?? null;
  const hasBracket = t.matches.some((m) => m.stage === "knockout");
  const leader = !hasBracket && t.status === "done" && ranking.length > 0 && !ranking[0].tied ? ranking[0].teamName : null;
  return {
    champion: stage("champion", 1),
    runnerUp: stage("champion", 1) ? stage("finalist", 1) : null,
    consolationChampion: stage("champion", 2),
    leaderOfPools: leader, // a tournament without final phase that is over: the first of the overall ranking (null while tied)
    ranking: ranking.slice(0, 16).map((r) => ({ rank: r.overallRank, tied: r.tied, team: r.teamName, reached: stageLabel(r.stage, messages) })),
    note: "champion is null until the final is played; ranking only counts finished matches.",
  };
}

export function serializeSchedule(t: PublicTournament, opts: { team?: string | null; locale: Locale }) {
  const { locale } = opts;
  const poolName = new Map(t.pools.map((p) => [p.id, p.name]));
  const wanted = opts.team ? normalizeName(opts.team) : null;
  const labels = publicLabelers(t, locale === "en" ? en : fr, locale);

  const all = t.matches.map((m) => ({
    round: m.tour,
    stage: m.stage,
    phase: labels.roundLabel(m) ?? null, // final phase matches: "Main bracket · Final"
    pool: m.poolId ? (poolName.get(m.poolId) ?? null) : null,
    field: m.fieldName,
    teamA: m.teamA || labels.source(m.sourceA),
    teamB: m.teamB || labels.source(m.sourceB),
    date: formatDate(m.startsAt, locale),
    startTime: formatTime(m.startsAt, locale),
    endTime: formatTime(m.endsAt, locale),
    startsAt: m.startsAt,
    endsAt: m.endsAt,
    status: m.status,
    score: m.scoreA !== null && m.scoreB !== null ? { teamA: m.scoreA, teamB: m.scoreB } : null,
    winner: winnerOf(m),
  }));

  if (!wanted) return { tournament: tournamentHeader(t, locale), outcome: outcome(t, locale), count: all.length, matches: all };

  // team filter: which published team names match, then their matches
  const teamNames = [...new Set(t.matches.flatMap((m) => [m.teamA, m.teamB]))];
  const matchedTeams = teamNames.filter((n) => normalizeName(n).includes(wanted));
  const matches = all.filter((m) => matchedTeams.includes(m.teamA) || matchedTeams.includes(m.teamB));
  return {
    tournament: tournamentHeader(t, locale),
    outcome: outcome(t, locale),
    teamQuery: opts.team,
    matchedTeams, // empty = no such team in the published schedule: the assistant must say it does not know
    count: matches.length,
    matches,
  };
}

export function serializeTeams(t: PublicTournament, locale: Locale) {
  return {
    tournament: tournamentHeader(t, locale),
    pools: t.pools.map((p) => ({ name: p.name, teams: p.teams.map((x) => x.name) })),
    withoutPool: t.unassignedTeams.map((x) => x.name),
    // only accepted teams are public: pending, rejected and waiting-list teams are never exposed
    note: "Only accepted teams are listed.",
  };
}
