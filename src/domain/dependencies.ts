import type { Source } from "./plan";

// Which matches must be over before a match of a later round may start. The ORDER OF THE ROUNDS comes first: a match whose team
// comes from a round (a rank in one of its pools) waits for the end of EVERY match of that round, not only of its own pool; a match
// whose team is the winner of another match waits for that match. Pure.
export type DependencyItem = {
  id: string;
  tour: number;
  stage: "pool" | "knockout";
  bracket: number | null;
  round: number | null;
  slot: number | null;
  sources: readonly Source[]; // where its teams come from (empty for a match whose teams are known from the start)
};

export function computeDependencies(items: readonly DependencyItem[]): Map<string, string[]> {
  const knockout = new Map<string, string>(); // "tour:bracket:round:slot" -> id
  for (const m of items) if (m.stage === "knockout" && m.bracket !== null && m.round !== null && m.slot !== null) knockout.set(`${m.tour}:${m.bracket}:${m.round}:${m.slot}`, m.id);
  const byTour = new Map<number, string[]>();
  for (const m of items) byTour.set(m.tour, [...(byTour.get(m.tour) ?? []), m.id]);

  const result = new Map<string, string[]>();
  for (const m of items) {
    const deps = new Set<string>();
    for (const source of m.sources) {
      if (source.k === "winner") {
        const id = knockout.get(`${source.tour}:${source.bracket}:${source.round}:${source.slot}`);
        if (id) deps.add(id);
      } else {
        for (const id of byTour.get(source.tour) ?? []) if (id !== m.id) deps.add(id);
      }
    }
    if (deps.size > 0) result.set(m.id, [...deps]);
  }
  return result;
}
