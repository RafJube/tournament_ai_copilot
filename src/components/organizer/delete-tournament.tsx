"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { deleteTournament } from "@/app/organizer/[id]/settings/actions";

type Labels = { title: string; text: string; open: string; typeName: string; confirm: string; cancel: string };

// Danger zone: the deletion is irreversible, so it asks to type the tournament's name (checked again on the server).
export function DeleteTournament({ tournamentId, name, summary, error, labels: l }: { tournamentId: string; name: string; summary: string; error: string | null; labels: Labels }) {
  const [open, setOpen] = useState(error !== null);
  const [typed, setTyped] = useState("");
  return (
    <section role="alert" className="flex flex-col gap-3 rounded-lg border border-destructive/60 p-4" aria-label={l.title}>
      <h2 className="font-medium text-destructive">{l.title}</h2>
      <p className="text-sm">{l.text}</p>
      {error ? <p className="text-sm font-semibold text-destructive">{error}</p> : null}
      {!open ? (
        <div><Button type="button" variant="outline" className="border-destructive/60 text-destructive" onClick={() => setOpen(true)}>{l.open}</Button></div>
      ) : (
        <form action={deleteTournament} className="flex flex-col gap-3">
          <input type="hidden" name="tournamentId" value={tournamentId} />
          <p className="text-sm font-semibold">{summary}</p>
          <label className="flex flex-col gap-1 text-sm">
            {l.typeName.replace("{name}", name)}
            <input name="confirmName" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" className="h-10 rounded-lg border bg-background px-3" />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="destructive" disabled={typed.trim() !== name.trim()}>{l.confirm}</Button>
            <Button type="button" variant="ghost" onClick={() => { setOpen(false); setTyped(""); }}>{l.cancel}</Button>
          </div>
        </form>
      )}
    </section>
  );
}
