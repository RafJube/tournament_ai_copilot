"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Messages } from "@/lib/i18n/fr";
import type { CreateTournamentState } from "@/app/organizer/new/actions";

type Props = {
  action: (prev: CreateTournamentState, formData: FormData) => Promise<CreateTournamentState>;
  disciplines: { id: string; name: string }[];
  labels: Omit<Messages["organizer"]["create"], "errors" | "title" | "intro" | "noDisciplines">;
};

const controlClass =
  "h-9 w-full rounded-lg border border-input bg-transparent px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export function CreateTournamentForm({ action, disciplines, labels }: Props) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="disciplineId">{labels.discipline}</Label>
        <select id="disciplineId" name="disciplineId" required className={controlClass} defaultValue={disciplines[0]?.id}>
          {disciplines.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="name">{labels.name}</Label>
        <Input id="name" name="name" required maxLength={120} autoComplete="off" />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="startsAt">{labels.startsAt}</Label>
        <Input id="startsAt" name="startsAt" type="datetime-local" required />
        <p className="text-xs text-muted-foreground">{labels.startsAtHelp}</p>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="endsAt">{labels.endsAt}</Label>
        <Input id="endsAt" name="endsAt" type="datetime-local" />
        <p className="text-xs text-muted-foreground">{labels.endsAtHelp}</p>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="venue">{labels.venue}</Label>
        <Input id="venue" name="venue" maxLength={200} autoComplete="off" />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="fieldCount">{labels.fieldCount}</Label>
          <Input id="fieldCount" name="fieldCount" type="number" inputMode="numeric" min={1} max={20} step={1} defaultValue={2} required />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="capacity">{labels.capacity}</Label>
          <Input id="capacity" name="capacity" type="number" inputMode="numeric" min={2} max={1000} step={1} defaultValue={16} required />
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="breakMinutes">{labels.breakMinutes}</Label>
        <Input id="breakMinutes" name="breakMinutes" type="number" inputMode="numeric" min={0} max={240} step={1} defaultValue={10} required />
      </div>
      <div className="flex items-start gap-3">
        <input id="showOverallRanking" name="showOverallRanking" type="checkbox" className="mt-1 size-4 accent-court" />
        <div className="flex flex-col gap-1">
          <Label htmlFor="showOverallRanking">{labels.showOverall}</Label>
          <p className="text-xs text-muted-foreground">{labels.showOverallHelp}</p>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="formatDescription">{labels.formatDescription}</Label>
        <textarea id="formatDescription" name="formatDescription" rows={4} maxLength={2000} className={`${controlClass} h-auto py-2`} />
        <p className="text-xs text-muted-foreground">{labels.formatDescriptionHelp}</p>
      </div>
      {state.error ? (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" disabled={pending}>
        {labels.submit}
      </Button>
    </form>
  );
}
