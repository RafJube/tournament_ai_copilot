import type { Query, SectionProps } from "./types";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getI18n } from "@/lib/i18n/server";
import Link from "next/link";
import { loadPlanning } from "@/lib/organizer/load";
import { addField, removeField, setFieldAvailability } from "@/app/organizer/[id]/fields/actions";

export async function FieldsSection({ id, query: rawQuery, own }: SectionProps) {
  const { t } = await getI18n();

  const query: Query = own ? rawQuery : {};
  const errorKey = (Object.keys(t.planning.errors) as (keyof typeof t.planning.errors)[]).find((k) => k === query.error);
  const { tournament, fields, matches } = await loadPlanning(id);
  if (!tournament) notFound();

  const offIds = new Set(fields.filter((f) => !f.is_available).map((f) => f.id));
  const strayCount = matches.filter((m) => m.status === "scheduled" && m.field_id !== null && offIds.has(m.field_id)).length;

  return (
    <>
      <h2 id="fields-section" className="scroll-mt-24 font-display text-2xl font-bold">{t.planning.fields.title}</h2>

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
