import type { Query, SectionProps } from "./types";
import { loadTournamentExtras } from "@/lib/tournaments/endsAt";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DeleteTournament } from "@/components/organizer/delete-tournament";
import { RoundsFields } from "@/components/organizer/rounds-fields";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDate, formatTime } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { createClient } from "@/lib/supabase/server";
import { toVenueDateTimeInput } from "@/lib/time";
import { canEditTournament, isFormatLocked, TOURNAMENT_STATUSES } from "@/lib/tournaments/schemas";
import { updateTournamentDetails, updateTournamentSettings } from "@/app/organizer/[id]/settings/actions";

// read-only fields keep the look of the form, only a little muted
const lockedClass = "cursor-not-allowed bg-muted/40 text-muted-foreground";
const controlClass =
  "h-9 w-full rounded-lg border border-input bg-transparent px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export async function SettingsSection({ id, query: rawQuery, own }: SectionProps) {
  const { t, locale } = await getI18n();
  const query: Query = own ? rawQuery : {};

  const supabase = await createClient();
  const [{ data: tournament }, { data: disciplines }, { count: fieldCount }] = await Promise.all([
    supabase
      .from("tournaments")
      .select("id, name, slug, status, is_public, starts_at, venue, capacity, format_description, discipline_id, rules")
      .eq("id", id)
      .maybeSingle(),
    supabase.from("disciplines").select("id, name").order("name"),
    supabase.from("fields").select("id", { count: "exact", head: true }).eq("tournament_id", id),
  ]);
  if (!tournament) notFound();
  const { endsAt, showOverallRanking } = await loadTournamentExtras(supabase, id);
  const [{ count: teamCount }, { count: matchCount }] = await Promise.all([
    supabase.from("teams").select("id", { count: "exact", head: true }).eq("tournament_id", id).eq("is_placeholder", false),
    supabase.from("matches").select("id", { count: "exact", head: true }).eq("tournament_id", id),
  ]);

  const s = t.organizer.settings;
  const c = t.organizer.create;
  const isDraft = tournament.status === "draft";
  const { data: isAdmin } = await supabase.rpc("is_platform_admin");
  const canEdit = canEditTournament(tournament.status, isAdmin === true);
  // once registrations are open an organizer can no longer change the sport (teams and schedule depend on it; the database refuses it too)
  const sportLocked = tournament.status === "open" && isAdmin !== true;
  const sport = (disciplines ?? []).find((d) => d.id === tournament.discipline_id)?.name;
  const breakMinutes =
    typeof tournament.rules === "object" && tournament.rules !== null && !Array.isArray(tournament.rules)
      ? Number((tournament.rules as Record<string, unknown>).break_minutes ?? 0)
      : 0;
  // the rounds as written (null = "I don't know"), for the form
  const rawRules = (typeof tournament.rules === "object" && tournament.rules !== null && !Array.isArray(tournament.rules) ? tournament.rules : {}) as Record<string, unknown>;
  const rawRounds = (typeof rawRules.rounds === "object" && rawRules.rounds !== null ? rawRules.rounds : {}) as { count?: number | null; list?: Record<string, unknown>[] };
  const roundsCount = rawRounds.count === null ? "auto" : String(rawRounds.count ?? 1);
  const str = (v: unknown) => (typeof v === "number" ? String(v) : "");
  const roundValues = Array.from({ length: 4 }, (_, i) => {
    const r = rawRounds.list?.[i] ?? {};
    return { type: typeof r.type === "string" ? r.type : "", pools: str(r.pools), qualifiers: str(r.qualifiers), brackets: str(r.brackets), size: str(r.size) };
  });
  const firstRoundPoolCount = typeof rawRules.pool_count === "number" ? rawRules.pool_count : 1;
  const editErrorKey = (Object.keys(s.edit.errors) as (keyof typeof s.edit.errors)[]).find((k) => k === query.editError);

  const readOnlyDetails = (
    <dl className="grid gap-1 text-sm">
      {sport ? (
        <div className="flex gap-2">
          <dt className="text-muted-foreground">{c.discipline}</dt>
          <dd>{sport}</dd>
        </div>
      ) : null}
      <div className="flex gap-2">
        <dt className="text-muted-foreground">{c.startsAt}</dt>
        <dd>
          {formatDate(tournament.starts_at, locale)} {formatTime(tournament.starts_at, locale)}
        </dd>
      </div>
      {endsAt ? (
        <div className="flex gap-2">
          <dt className="text-muted-foreground">{c.endsAt}</dt>
          <dd>
            {formatDate(endsAt, locale)} {formatTime(endsAt, locale)}
          </dd>
        </div>
      ) : null}
      {tournament.venue ? (
        <div className="flex gap-2">
          <dt className="text-muted-foreground">{c.venue}</dt>
          <dd>{tournament.venue}</dd>
        </div>
      ) : null}
      {tournament.capacity ? (
        <div className="flex gap-2">
          <dt className="text-muted-foreground">{c.capacity}</dt>
          <dd>{tournament.capacity}</dd>
        </div>
      ) : null}
      <div className="flex gap-2">
        <dt className="text-muted-foreground">{c.breakMinutes}</dt>
        <dd>{breakMinutes}</dd>
      </div>
      {tournament.format_description ? (
        <div className="flex flex-col gap-1">
          <dt className="text-muted-foreground">{c.formatDescription}</dt>
          <dd className="whitespace-pre-wrap">{tournament.format_description}</dd>
        </div>
      ) : null}
    </dl>
  );
  const started = isFormatLocked(tournament.status);

  return (
    <>
      {query.saved === "1" || query.created === "1" ? (
        <p role="status" className="rounded-lg border p-3 text-sm">
          {query.created === "1" ? s.created : s.saved}
        </p>
      ) : null}
      {query.error ? (
        <p role="alert" className="text-sm text-destructive">
          {s.error}
        </p>
      ) : null}
      {editErrorKey ? (
        <p role="alert" className="text-sm text-destructive">
          {s.edit.errors[editErrorKey]}
        </p>
      ) : null}

      {started || canEdit ? (
        <form key={JSON.stringify([tournament.starts_at, endsAt, tournament.capacity, tournament.name, tournament.rules])} action={updateTournamentDetails} className="flex flex-col gap-4 rounded-lg border p-4">
          <input type="hidden" name="tournamentId" value={id} />
          <h2 className="font-medium">{s.edit.title}</h2>
          <div className="flex flex-col gap-2">
            <Label htmlFor="disciplineId">{c.discipline}</Label>
            <select id="disciplineId" name="disciplineId" required disabled={started || sportLocked} defaultValue={tournament.discipline_id} className={`${controlClass} ${started || sportLocked ? lockedClass : ""}`}>
              {(disciplines ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            {sportLocked ? <><input type="hidden" name="disciplineId" value={tournament.discipline_id} /><p className="text-xs text-muted-foreground">{s.edit.sportLocked}</p></> : null}
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="name">{c.name}</Label>
            <Input id="name" name="name" required maxLength={120} autoComplete="off" defaultValue={tournament.name} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="startsAt">{c.startsAt}</Label>
            <Input id="startsAt" name="startsAt" type="datetime-local" required readOnly={started} className={started ? lockedClass : ""} defaultValue={toVenueDateTimeInput(tournament.starts_at)} />
            <p className="text-xs text-muted-foreground">{c.startsAtHelp}</p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="endsAt">{c.endsAt}</Label>
            <Input id="endsAt" name="endsAt" type="datetime-local" readOnly={started} className={started ? lockedClass : ""} defaultValue={endsAt ? toVenueDateTimeInput(endsAt) : ""} />
            <p className="text-xs text-muted-foreground">{c.endsAtHelp}</p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="venue">{c.venue}</Label>
            <Input id="venue" name="venue" maxLength={200} autoComplete="off" readOnly={started} className={started ? lockedClass : ""} defaultValue={tournament.venue ?? ""} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="capacity">{c.capacity}</Label>
              <Input id="capacity" name="capacity" type="number" inputMode="numeric" min={2} max={1000} step={1} required readOnly={started} className={started ? lockedClass : ""} defaultValue={tournament.capacity ?? 16} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="breakMinutes">{c.breakMinutes}</Label>
              <Input id="breakMinutes" name="breakMinutes" type="number" inputMode="numeric" min={0} max={240} step={1} required readOnly={started} className={started ? lockedClass : ""} defaultValue={breakMinutes} />
            </div>
          </div>
          <RoundsFields initialCount={roundsCount} initialRounds={roundValues} firstRoundPoolCount={firstRoundPoolCount} readOnly={started} labels={c.rounds} />
          <div className="flex items-start gap-3">
            <input id="showOverallRanking" name="showOverallRanking" type="checkbox" defaultChecked={showOverallRanking} className="mt-1 size-4 accent-court" />
            <div className="flex flex-col gap-1">
              <Label htmlFor="showOverallRanking">{c.showOverall}</Label>
              <p className="text-xs text-muted-foreground">{c.showOverallHelp}</p>
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="formatDescription">{c.formatDescription}</Label>
            <textarea
              id="formatDescription"
              name="formatDescription"
              rows={4}
              maxLength={2000}
              readOnly={started}
              defaultValue={tournament.format_description ?? ""}
              className={`${controlClass} h-auto py-2 ${started ? lockedClass : ""}`}
            />
            <p className="text-xs text-muted-foreground">{c.formatDescriptionHelp}</p>
          </div>
          <p className="text-sm">
            {s.edit.fields} : {fieldCount ?? 0} ·{" "}
            <Link href={`/organizer/${id}/fields`} className="underline underline-offset-4">
              {s.edit.manageFields}
            </Link>
          </p>
          {started ? <p className="text-xs text-muted-foreground">{s.edit.startedNote}</p> : <p className="text-xs text-muted-foreground">{s.edit.scheduleWarning}</p>}
          {tournament.status === "open" && !started ? <p role="note" className="rounded-lg border border-amber-500/60 p-3 text-sm">{s.edit.openWarning}</p> : null}
          <div>
            <Button type="submit">{started ? s.edit.saveStarted : s.edit.save}</Button>
          </div>
        </form>
      ) : (
        <>
          {readOnlyDetails}
          <p className="text-xs text-muted-foreground">{s.edit.draftOnly}</p>
        </>
      )}

      <form action={updateTournamentSettings} className="flex flex-col gap-4 rounded-lg border p-4">
        <input type="hidden" name="tournamentId" value={id} />
        <div className="flex flex-col gap-2">
          <Label htmlFor="status">{s.status}</Label>
          <select id="status" name="status" defaultValue={tournament.status} className={controlClass}>
            {TOURNAMENT_STATUSES.map((value) => (
              <option key={value} value={value}>
                {t.tournament.status[value]}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="isPublic" defaultChecked={tournament.is_public} className="size-4" />
            {s.public}
          </label>
          <p className="text-xs text-muted-foreground">{s.publicHelp}</p>
          {isDraft ? <p className="text-xs text-muted-foreground">{s.draftHelp}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit">{s.save}</Button>
          {tournament.is_public ? (
            <Link href={`/t/${tournament.slug}`} className="text-sm underline-offset-4 hover:underline">
              {s.publicPage}
            </Link>
          ) : null}
        </div>
      </form>
      {isAdmin === true || isDraft ? (
        <DeleteTournament
          tournamentId={id}
          name={tournament.name}
          summary={s.delete.summary.replace("{teams}", String(teamCount ?? 0)).replace("{matches}", String(matchCount ?? 0))}
          error={query.error === "deleteName" ? s.delete.errorName : query.error === "deleteForbidden" ? s.delete.errorForbidden : query.error === "deleteFailed" ? s.delete.errorFailed : null}
          labels={s.delete}
        />
      ) : null}
    </>
  );
}
