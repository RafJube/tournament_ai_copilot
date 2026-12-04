import type { ReactNode } from "react";

// One score line shared by the public cards and the organizer's cards, so both look the same:
// team A on the left, team B on the right, and in the middle either the score or the sets (one pair of boxes per set).
export const nameClass = "min-w-0 flex-1 break-words font-display text-xl leading-tight";

export function ScoreLine({ nameA, nameB, aWins = false, bWins = false, children }: {
  nameA: ReactNode; nameB: ReactNode; aWins?: boolean; bWins?: boolean; children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3">
      <span className={`${nameClass} ${aWins ? "font-bold" : "font-semibold"}`}>{nameA}</span>
      {children}
      <span className={`${nameClass} text-right ${bWins ? "font-bold" : "font-semibold"}`}>{nameB}</span>
    </div>
  );
}

const box = "flex items-center justify-center rounded-lg font-display font-bold tabular-nums";

// the match score (a single pair of big boxes)
export function ScoreBoxes({ a, b, aWins = false, bWins = false }: { a: ReactNode; b: ReactNode; aWins?: boolean; bWins?: boolean }) {
  return (
    <div className="flex shrink-0 items-center gap-2">
      <span className={`${box} h-10 w-14 text-2xl ${aWins ? "bg-navy text-white" : "bg-muted"}`}>{a}</span>
      <span>–</span>
      <span className={`${box} h-10 w-14 text-2xl ${bWins ? "bg-navy text-white" : "bg-muted"}`}>{b}</span>
    </div>
  );
}

// the sets between the two names: one small pair per set, the winner of a set in navy; no "Set 1" label needed
export function SetBoxes({ sets, total }: { sets: readonly (readonly [number, number])[]; total?: ReactNode }) {
  return (
    <div className="flex shrink-0 flex-col items-center gap-1">
      {sets.map(([a, b], i) => (
        <div key={i} className="flex items-center gap-1.5">
          <span className={`${box} h-8 w-11 text-lg ${a > b ? "bg-navy text-white" : "bg-muted"}`}>{a}</span>
          <span className="text-sm">–</span>
          <span className={`${box} h-8 w-11 text-lg ${b > a ? "bg-navy text-white" : "bg-muted"}`}>{b}</span>
        </div>
      ))}
      {total ? <span className="text-xs font-semibold tabular-nums text-muted-foreground">{total}</span> : null}
    </div>
  );
}

// the same pair of boxes, as inputs (score entry)
export const setInputClass = `${box} h-8 w-11 border bg-background px-1 text-center text-lg`;
