import { DISPLAY_TIME_ZONE, formatDate, formatTime } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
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

export function serializeSchedule(t: PublicTournament, opts: { team?: string | null; locale: Locale }) {
  const { locale } = opts;
  const poolName = new Map(t.pools.map((p) => [p.id, p.name]));
  const wanted = opts.team ? normalizeName(opts.team) : null;

  const all = t.matches.map((m) => ({
    pool: m.poolId ? (poolName.get(m.poolId) ?? null) : null,
    field: m.fieldName,
    teamA: m.teamA || "À déterminer",
    teamB: m.teamB || "À déterminer",
    date: formatDate(m.startsAt, locale),
    startTime: formatTime(m.startsAt, locale),
    endTime: formatTime(m.endsAt, locale),
    startsAt: m.startsAt,
    endsAt: m.endsAt,
    status: m.status,
    score: m.scoreA !== null && m.scoreB !== null ? { teamA: m.scoreA, teamB: m.scoreB } : null,
  }));

  if (!wanted) return { tournament: tournamentHeader(t, locale), count: all.length, matches: all };

  // team filter: which published team names match, then their matches
  const teamNames = [...new Set(t.matches.flatMap((m) => [m.teamA, m.teamB]))];
  const matchedTeams = teamNames.filter((n) => normalizeName(n).includes(wanted));
  const matches = all.filter((m) => matchedTeams.includes(m.teamA) || matchedTeams.includes(m.teamB));
  return {
    tournament: tournamentHeader(t, locale),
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
