"use client";

import { useState } from "react";

export type RoundValues = { type: string; pools: string; qualifiers: string; brackets: string; size: string };
export type RoundsFieldsLabels = {
  title: string; help: string; count: string; dontKnow: string; dontKnowShort: string; round: string; type: string;
  pools: string; knockout: string; poolsCount: string; qualifiers: string; qualifiersHelp: string; brackets: string; bracket1: string; bracket2: string;
  firstRoundPools: string; oneRound: string; nRounds: string; poolsOfRound1: string;
  size: string; sizeHelp: string; sizes: { "2": string; "4": string; "8": string; "16": string; "32": string };
};

const control = "h-9 w-full rounded-lg border border-input bg-transparent px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const locked = "cursor-not-allowed bg-muted/40 text-muted-foreground";

// "Number of rounds" then, for each round, its type (pools or direct elimination) and what follows from it:
// pools -> number of pools (rounds 2+) and, when another round follows, how many teams per pool qualify;
// direct elimination -> one bracket or two (main + consolation). "I don't know" lets the AI decide any of it.
export function RoundsFields({ initialCount, initialRounds, firstRoundPoolCount, readOnly, labels: l }: {
  initialCount: string; initialRounds: RoundValues[]; firstRoundPoolCount: number; readOnly: boolean; labels: RoundsFieldsLabels;
}) {
  const [count, setCount] = useState(initialCount);
  const [types, setTypes] = useState<string[]>(initialRounds.map((r) => r.type));
  // the bracket size chosen for each round ("auto" = left to the AI): while a size is given, the qualifiers per pool are not used
  const [sizes, setSizes] = useState<string[]>(initialRounds.map((r) => r.size || "auto"));
  const n = count === "auto" ? 0 : Number(count);
  const cls = (extra = "") => `${control} ${readOnly ? locked : ""} ${extra}`;

  return (
    <fieldset className="flex flex-col gap-3 rounded-lg border p-3">
      <legend className="px-1 text-sm font-medium">{l.title}</legend>
      <p className="text-xs text-muted-foreground">{l.help}</p>
      <div className="flex flex-col gap-2">
        <label htmlFor="roundsCount" className="text-sm font-medium">{l.count}</label>
        <select id="roundsCount" name="roundsCount" value={count} disabled={readOnly} onChange={(e) => setCount(e.target.value)} className={cls("sm:w-72")}>
          <option value="auto">{l.dontKnow}</option>
          <option value="1">{l.oneRound}</option>
          {[2, 3, 4].map((k) => <option key={k} value={k}>{l.nRounds.replace("{n}", String(k))}</option>)}
        </select>
      </div>

      {Array.from({ length: n }, (_, index) => {
        const i = index + 1;
        const initial = initialRounds[index] ?? { type: "", pools: "", qualifiers: "", brackets: "", size: "" };
        const nextIsSizedBracket = index + 1 < n && ((types[index + 1] ?? initialRounds[index + 1]?.type) === "knockout") && (sizes[index + 1] ?? (initialRounds[index + 1]?.size || "auto")) !== "auto";
        const last = i === n;
        const type = i === 1 ? "pools" : (types[index] ?? initial.type) || "auto";
        const setType = (value: string) => setTypes((current) => { const next = [...current]; next[index] = value; return next; });
        return (
          <div key={i} className="flex flex-col gap-3 rounded-lg bg-muted/40 p-3">
            <p className="text-sm font-semibold">{l.round.replace("{n}", String(i))}</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="flex flex-col gap-2">
                <label htmlFor={`round${i}Type`} className="text-xs text-muted-foreground">{l.type}</label>
                {i === 1 ? (
                  <>
                    <input type="hidden" name="round1Type" value="pools" />
                    <p className="flex h-9 items-center text-sm">{l.firstRoundPools.replace("{n}", String(firstRoundPoolCount))}</p>
                  </>
                ) : (
                  <select id={`round${i}Type`} name={`round${i}Type`} value={type} disabled={readOnly} onChange={(e) => setType(e.target.value)} className={cls()}>
                    <option value="auto">{l.dontKnow}</option>
                    <option value="pools">{l.pools}</option>
                    {last ? <option value="knockout">{l.knockout}</option> : null}
                  </select>
                )}
              </div>
              {type === "pools" && i > 1 ? (
                <div className="flex flex-col gap-2">
                  <label htmlFor={`round${i}Pools`} className="text-xs text-muted-foreground">{l.poolsCount}</label>
                  <input id={`round${i}Pools`} name={`round${i}Pools`} type="number" inputMode="numeric" min={1} max={26} placeholder={l.dontKnowShort} readOnly={readOnly} defaultValue={initial.pools} className={cls()} />
                </div>
              ) : null}
              {type === "pools" && !last && !nextIsSizedBracket ? (
                <div className="flex flex-col gap-2">
                  <label htmlFor={`round${i}Qualifiers`} className="text-xs text-muted-foreground">{l.qualifiers}</label>
                  <input id={`round${i}Qualifiers`} name={`round${i}Qualifiers`} type="number" inputMode="numeric" min={1} max={16} placeholder={l.dontKnowShort} readOnly={readOnly} defaultValue={initial.qualifiers} className={cls()} />
                </div>
              ) : null}
              {type === "knockout" ? (
                <div className="flex flex-col gap-2">
                  <label htmlFor={`round${i}Size`} className="text-xs text-muted-foreground">{l.size}</label>
                  <select id={`round${i}Size`} name={`round${i}Size`} value={sizes[index] ?? (initial.size || "auto")} disabled={readOnly} onChange={(e) => setSizes((current) => { const next = [...current]; next[index] = e.target.value; return next; })} className={cls()}>
                    <option value="auto">{l.dontKnow}</option>
                    {(["2", "4", "8", "16", "32"] as const).map((k) => <option key={k} value={k}>{l.sizes[k]}</option>)}
                  </select>
                </div>
              ) : null}
              {type === "knockout" ? (
                <div className="flex flex-col gap-2">
                  <label htmlFor={`round${i}Brackets`} className="text-xs text-muted-foreground">{l.brackets}</label>
                  <select id={`round${i}Brackets`} name={`round${i}Brackets`} defaultValue={initial.brackets || "auto"} disabled={readOnly} className={cls()}>
                    <option value="auto">{l.dontKnow}</option>
                    <option value="1">{l.bracket1}</option>
                    <option value="2">{l.bracket2}</option>
                  </select>
                </div>
              ) : null}
            </div>
            {type === "pools" && !last && !nextIsSizedBracket ? <p className="text-xs text-muted-foreground">{l.qualifiersHelp.replace("{next}", String(i + 1))}</p> : null}
            {type === "knockout" ? <p className="text-xs text-muted-foreground">{l.sizeHelp}</p> : null}
          </div>
        );
      })}
    </fieldset>
  );
}
