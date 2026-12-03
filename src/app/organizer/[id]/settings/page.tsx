import { loadTournamentExtras } from "@/lib/tournaments/endsAt";
import { TournamentStatusBadge } from "@/components/tournament/status-badge";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { OrganizerNav } from "@/components/organizer/organizer-nav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requireTournamentRole } from "@/lib/auth/guards";
import { formatDate, formatTime } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { createClient } from "@/lib/supabase/server";
import { toVenueDateTimeInput } from "@/lib/time";
import { canEditTournament, TOURNAMENT_STATUSES } from "@/lib/tournaments/schemas";
import { updateTournamentDetails, updateTournamentSettings } from "./actions";

const controlClass =
  "h-9 w-full rounded-lg border border-input bg-transparent px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export default function SettingsPage({ params, searchParams }: PageProps<"/organizer/[id]/settings">) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6">
      <Suspense fallback={null}>
        <Content params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Content({
  params,
  searchParams,
}: {
  params: PageProps<"/organizer/[id]/settings">["params"];
  searchParams: PageProps<"/organizer/[id]/settings">["searchParams"];
}) {
  const { t, locale } = await getI18n();
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();
  await requireTournamentRole(id, "organizer");
  const query = await searchParams;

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

  const s = t.organizer.settings;
  const c = t.organizer.create;
  const isDraft = tournament.status === "draft";
  const { data: isAdmin } = await supabase.rpc("is_platform_admin");
  const canEdit = canEditTournament(tournament.status, isAdmin === true);
  const sport = (disciplines ?? []).find((d) => d.id === tournament.discipline_id)?.name;
  const breakMinutes =
    typeof tournament.rules === "object" && tournament.rules !== null && !Array.isArray(tournament.rules)
      ? Number((tournament.rules as Record<string, unknown>).break_minutes ?? 0)
      : 0;
  const editErrorKey = (Object.keys(s.edit.errors) as (keyof typeof s.edit.errors)[]).find((k) => k === query.editError);

  return (
    <>
      <OrganizerNav id={id} current="settings" />
      <header>
        <h1 className="text-xl font-semibold">{s.title}</h1>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">{tournament.name} <TournamentStatusBadge tournamentId={id} /></p>
      </header>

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

      {canEdit ? (
        <form action={updateTournamentDetails} className="flex flex-col gap-4 rounded-lg border p-4">
          <input type="hidden" name="tournamentId" value={id} />
          <h2 className="font-medium">{s.edit.title}</h2>
          <div className="flex flex-col gap-2">
            <Label htmlFor="disciplineId">{c.discipline}</Label>
            <select id="disciplineId" name="disciplineId" required defaultValue={tournament.discipline_id} className={controlClass}>
              {(disciplines ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="name">{c.name}</Label>
            <Input id="name" name="name" required maxLength={120} autoComplete="off" defaultValue={tournament.name} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="startsAt">{c.startsAt}</Label>
            <Input id="startsAt" name="startsAt" type="datetime-local" required defaultValue={toVenueDateTimeInput(tournament.starts_at)} />
            <p className="text-xs text-muted-foreground">{c.startsAtHelp}</p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="endsAt">{c.endsAt}</Label>
            <Input id="endsAt" name="endsAt" type="datetime-local" defaultValue={endsAt ? toVenueDateTimeInput(endsAt) : ""} />
            <p className="text-xs text-muted-foreground">{c.endsAtHelp}</p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="venue">{c.venue}</Label>
            <Input id="venue" name="venue" maxLength={200} autoComplete="off" defaultValue={tournament.venue ?? ""} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="capacity">{c.capacity}</Label>
              <Input id="capacity" name="capacity" type="number" inputMode="numeric" min={2} max={1000} step={1} required defaultValue={tournament.capacity ?? 16} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="breakMinutes">{c.breakMinutes}</Label>
              <Input id="breakMinutes" name="breakMinutes" type="number" inputMode="numeric" min={0} max={240} step={1} required defaultValue={breakMinutes} />
            </div>
          </div>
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
              defaultValue={tournament.format_description ?? ""}
              className={`${controlClass} h-auto py-2`}
            />
            <p className="text-xs text-muted-foreground">{c.formatDescriptionHelp}</p>
          </div>
          <p className="text-sm">
            {s.edit.fields} : {fieldCount ?? 0} ·{" "}
            <Link href={`/organizer/${id}/fields`} className="underline underline-offset-4">
              {s.edit.manageFields}
            </Link>
          </p>
          <p className="text-xs text-muted-foreground">{s.edit.scheduleWarning}</p>
          <div>
            <Button type="submit">{s.edit.save}</Button>
          </div>
        </form>
      ) : (
        <>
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
    </>
  );
}
