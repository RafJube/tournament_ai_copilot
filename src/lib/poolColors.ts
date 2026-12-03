// A colour per pool (by its order: Poule A, B, C...), used for the pool headers and the pool tags on every card so that a
// pool is recognised at a glance. The header uses EXACTLY the colour of the tag (soft background, dark text): one colour per
// pool everywhere. Classes are written out in full so that Tailwind keeps them.
export type PoolColor = { header: string; chip: string; dot: string };

const PALETTE: PoolColor[] = [
  { header: "bg-blue-100 text-blue-900 dark:bg-blue-900/50 dark:text-blue-100", chip: "bg-blue-100 text-blue-900 dark:bg-blue-900/50 dark:text-blue-100", dot: "bg-blue-600" },
  { header: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-100", chip: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-100", dot: "bg-emerald-600" },
  { header: "bg-violet-100 text-violet-900 dark:bg-violet-900/50 dark:text-violet-100", chip: "bg-violet-100 text-violet-900 dark:bg-violet-900/50 dark:text-violet-100", dot: "bg-violet-600" },
  { header: "bg-rose-100 text-rose-900 dark:bg-rose-900/50 dark:text-rose-100", chip: "bg-rose-100 text-rose-900 dark:bg-rose-900/50 dark:text-rose-100", dot: "bg-rose-600" },
  { header: "bg-teal-100 text-teal-900 dark:bg-teal-900/50 dark:text-teal-100", chip: "bg-teal-100 text-teal-900 dark:bg-teal-900/50 dark:text-teal-100", dot: "bg-teal-600" },
  { header: "bg-fuchsia-100 text-fuchsia-900 dark:bg-fuchsia-900/50 dark:text-fuchsia-100", chip: "bg-fuchsia-100 text-fuchsia-900 dark:bg-fuchsia-900/50 dark:text-fuchsia-100", dot: "bg-fuchsia-600" },
  { header: "bg-cyan-100 text-cyan-900 dark:bg-cyan-900/50 dark:text-cyan-100", chip: "bg-cyan-100 text-cyan-900 dark:bg-cyan-900/50 dark:text-cyan-100", dot: "bg-cyan-600" },
  { header: "bg-lime-100 text-lime-900 dark:bg-lime-900/50 dark:text-lime-100", chip: "bg-lime-100 text-lime-900 dark:bg-lime-900/50 dark:text-lime-100", dot: "bg-lime-600" },
];

const NONE: PoolColor = { header: "bg-muted text-muted-foreground", chip: "border text-muted-foreground", dot: "bg-muted-foreground" };

// index = position of the pool in the tournament (0 for the first pool); null = no pool
export function poolColor(index: number | null | undefined): PoolColor {
  if (index === null || index === undefined || index < 0) return NONE;
  return PALETTE[index % PALETTE.length];
}

// pool id -> colour, from the pools in display order
export function poolColorMap(poolIds: readonly string[]): Map<string, PoolColor> {
  return new Map(poolIds.map((id, index) => [id, poolColor(index)]));
}
