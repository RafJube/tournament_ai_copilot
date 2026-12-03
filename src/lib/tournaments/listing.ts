// Pure helpers of the public tournament list: filters and the order "finished, running, upcoming".
export type ListedTournament = { name: string; startsAt: string; venue: string | null; status: string; sport: string };
export type ListFilters = { q?: string; sport?: string; venue?: string; status?: string };

// accents and case do not matter when searching ("elan" finds "Élan")
const fold = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

export function filterTournaments<T extends ListedTournament>(list: readonly T[], filters: ListFilters): T[] {
  const q = fold(filters.q ?? "");
  return list.filter(
    (t) =>
      (q === "" || fold(t.name).includes(q)) &&
      (!filters.sport || t.sport === filters.sport) &&
      (!filters.status || t.status === filters.status) &&
      (!filters.venue || (t.venue ?? "") === filters.venue),
  );
}

export const GROUP_ORDER = ["done", "running", "open"] as const;
export type GroupKey = (typeof GROUP_ORDER)[number];

// Finished first, then running, then upcoming (drafts are not listed).
// Inside a group: finished = most recent first; the others = soonest first.
export function groupTournaments<T extends ListedTournament>(list: readonly T[]): { key: GroupKey; items: T[] }[] {
  return GROUP_ORDER.map((key) => {
    const items = list.filter((t) => t.status === key);
    items.sort((a, b) => (key === "done" ? b.startsAt.localeCompare(a.startsAt) : a.startsAt.localeCompare(b.startsAt)));
    return { key, items };
  }).filter((g) => g.items.length > 0);
}

export const distinct = (values: readonly (string | null | undefined)[]): string[] =>
  [...new Set(values.filter((v): v is string => !!v))].sort((a, b) => a.localeCompare(b));
