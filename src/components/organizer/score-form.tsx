"use client";

import { useState } from "react";
import { maxSets, type EntryConfig } from "@/domain";
import { Button } from "@/components/ui/button";
import { ScoreBoxes, ScoreLine, SetBoxes, setInputClass } from "@/components/match/score-line";
import { saveResultAction } from "@/app/organizer/[id]/scores/actions";
import type { Messages } from "@/lib/i18n/fr";

const numberInput = "h-11 w-16 rounded-lg border bg-background px-2 text-center font-display text-2xl font-bold tabular-nums";

type Labels = Messages["planning"]["scores"];

// Score entry of ONE match (live score, finish, or correction of a finished match). The sport's definition decides the
// shape (sets or a single score); the server action validates (domain/scoreEntry.ts) and the database re-checks.
export function ScoreForm({ tournamentId, matchId, nameA, nameB, cfg, status, scoreA, scoreB, sets, labels: s, locked = false }: {
  tournamentId: string;
  matchId: string;
  nameA: string;
  nameB: string;
  cfg: EntryConfig;
  status: "in_progress" | "done";
  scoreA: number | null;
  scoreB: number | null;
  sets: [number, number][];
  labels: Labels;
  locked?: boolean; // a forfeit is final: the result is shown, never editable
}) {
  const tracked = cfg.kind === "sets" && cfg.trackSetPoints;
  // a finished match shows its result as text, in the very layout of the entry; "Corriger" turns the boxes into inputs
  const [editing, setEditing] = useState(status !== "done");
  if (!editing || locked) {
    const shown = (v: number | null | undefined) => (v === null || v === undefined ? "–" : String(v));
    return (
      <div className="flex flex-col gap-3">
        {tracked ? (
          <ScoreLine nameA={nameA} nameB={nameB} aWins={status === "done" && (scoreA ?? 0) > (scoreB ?? 0)} bWins={status === "done" && (scoreB ?? 0) > (scoreA ?? 0)}>
            <SetBoxes sets={sets} total={`${shown(scoreA)} – ${shown(scoreB)}`} />
          </ScoreLine>
        ) : (
          <ScoreLine nameA={nameA} nameB={nameB} aWins={status === "done" && (scoreA ?? 0) > (scoreB ?? 0)} bWins={status === "done" && (scoreB ?? 0) > (scoreA ?? 0)}>
            <ScoreBoxes a={shown(scoreA)} b={shown(scoreB)} aWins={status === "done" && (scoreA ?? 0) > (scoreB ?? 0)} bWins={status === "done" && (scoreB ?? 0) > (scoreA ?? 0)} />
          </ScoreLine>
        )}
        {!locked ? <div><button type="button" onClick={() => setEditing(true)} className="text-xs font-semibold underline-offset-4 hover:underline">{s.correct}</button></div> : null}
      </div>
    );
  }
  return (
    <form action={saveResultAction} className="flex flex-col gap-3">
      <input type="hidden" name="tournamentId" value={tournamentId} />
      <input type="hidden" name="matchId" value={matchId} />
      {tracked ? (
        <div className="flex flex-col gap-1">
          <ScoreLine nameA={nameA} nameB={nameB}>
            <div className="flex shrink-0 flex-col items-center gap-1">
              {Array.from({ length: maxSets(cfg) }, (_, i) => (
                <div key={i} className="flex items-center gap-1.5">
                  <input name={`set${i + 1}a`} type="number" min={0} inputMode="numeric" defaultValue={sets[i]?.[0] ?? ""} aria-label={`${s.setN.replace("{n}", String(i + 1))} ${nameA}`} className={setInputClass} />
                  <span className="text-sm">–</span>
                  <input name={`set${i + 1}b`} type="number" min={0} inputMode="numeric" defaultValue={sets[i]?.[1] ?? ""} aria-label={`${s.setN.replace("{n}", String(i + 1))} ${nameB}`} className={setInputClass} />
                </div>
              ))}
            </div>
          </ScoreLine>
          <p className="text-center text-xs text-muted-foreground">{s.setsHelp}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2 text-sm">
            <span className="min-w-0 flex-1 break-words font-display text-xl font-semibold leading-tight">{nameA}</span>
            <input name="scoreA" type="number" min={0} inputMode="numeric" defaultValue={scoreA ?? ""} aria-label={`${s.scoreOf} ${nameA}`} className={numberInput} />
            <span>–</span>
            <input name="scoreB" type="number" min={0} inputMode="numeric" defaultValue={scoreB ?? ""} aria-label={`${s.scoreOf} ${nameB}`} className={numberInput} />
            <span className="min-w-0 flex-1 break-words text-right font-display text-xl font-semibold leading-tight">{nameB}</span>
          </div>
          {cfg.kind === "sets" ? <p className="text-xs text-muted-foreground">{s.setsWonHelp}</p> : null}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {status === "in_progress" ? <Button type="submit" name="intent" value="live" variant="outline">{s.saveLive}</Button> : null}
        <Button type="submit" name="intent" value="finish" variant={status === "done" ? "outline" : "default"}>
          {status === "done" ? s.saveCorrection : s.finish}
        </Button>
        {status === "done" ? <Button type="button" variant="ghost" onClick={() => setEditing(false)}>{s.cancelCorrection}</Button> : null}
      </div>
    </form>
  );
}
