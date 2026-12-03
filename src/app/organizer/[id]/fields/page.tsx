import { TournamentStatusBadge } from "@/components/tournament/status-badge";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { OrganizerNav } from "@/components/organizer/organizer-nav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requireTournamentRole } from "@/lib/auth/guards";
import { getI18n } from "@/lib/i18n/server";
import Link from "next/link";
import { loadPlanning } from "@/lib/organizer/load";
import { addField, removeField, setFieldAvailability } from "./actions";

export default function FieldsPage({ params, searchParams }: PageProps<"/organizer/[id]/fields">) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6">
      <Suspense fallback={null}>
        <Content params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Content({ params, searchParams }: { params: PageProps<"/organizer/[id]/fields">["params"]; searchParams: PageProps<"/organizer/[id]/fields">["searchParams"] }) {
  const { t } = await getI18n();
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();
  await requireTournamentRole(id, "organizer");

  const query = await searchParams;
  const errorKey = (Object.keys(t.planning.errors) as (keyof typeof t.planning.errors)[]).find((k) => k === query.error);
  const { tournament, fields, matches } = await loadPlanning(id);
  if (!tournament) notFound();

  const offIds = new Set(fields.filter((f) => !f.is_available).map((f) => f.id));
  const strayCount = matches.filter((m) => m.status === "scheduled" && m.field_id !== null && offIds.has(m.field_id)).length;

  return (
    <>
      <OrganizerNav id={id} current="fields" />
      <header>
        <h1 className="text-xl font-semibold">{t.planning.fields.title}</h1>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">{tournament.name} <TournamentStatusBadge tournamentId={id} /></p>
      </header>

      {errorKey ? (
        <p role="alert" className="rounded-lg border border-destructive/50 p-3 text-sm text-destructive">{t.planning.errors[errorKey]}</p>
      ) : null}

      {strayCount > 0 ? (
        <p role="status" className="rounded-lg border border-amber-500/60 p-3 text-sm">
          {(strayCount === 1 ? t.planning.fields.strayNote : t.planning.fields.strayNoteMany).replace("{n}", String(strayCount))}{" "}
          <Link href={`/organizer/${id}/schedule`} className="underline underline-offset-4">{t.planning.fields.strayLink}</Link>
        </p>
      ) : null}

      <form action={addField} className="flex items-end gap-2">
        <input type="hidden" name="tournamentId" value={id} />
        <div className="flex flex-1 flex-col gap-2">
          <Label htmlFor="name">{t.planning.fields.name}</Label>
          <Input id="name" name="name" required maxLength={60} autoComplete="off" />
        </div>
        <Button type="submit">{t.planning.fields.add}</Button>
      </form>

      {fields.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.planning.fields.none}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {fields.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
              <div>
                <p className="font-medium">{f.name}</p>
                <p className="text-xs text-muted-foreground">{f.is_available ? t.planning.fields.available : t.planning.fields.unavailable}</p>
              </div>
              <div className="flex gap-2">
                <form action={setFieldAvailability}>
                  <input type="hidden" name="tournamentId" value={id} />
                  <input type="hidden" name="fieldId" value={f.id} />
                  <input type="hidden" name="available" value={f.is_available ? "false" : "true"} />
                  <Button type="submit" size="sm" variant="outline">
                    {f.is_available ? t.planning.fields.markUnavailable : t.planning.fields.markAvailable}
                  </Button>
                </form>
                <form action={removeField}>
                  <input type="hidden" name="tournamentId" value={id} />
                  <input type="hidden" name="fieldId" value={f.id} />
                  <Button type="submit" size="sm" variant="ghost">{t.planning.fields.remove}</Button>
                </form>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
