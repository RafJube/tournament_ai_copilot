import { AutoFilterForm } from "@/components/ui/auto-filter-form";
import Link from "next/link";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/tournament/status-badge";
import { formatDate } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { distinct, filterTournaments, groupTournaments } from "@/lib/tournaments/listing";
import { listPublicTournaments } from "@/lib/tournaments/public";

export default async function HomePage({ searchParams }: PageProps<"/">) {
  const { t } = await getI18n();
  return (
    <>
      <section className="border-b-4 border-court bg-navy text-white">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-10">
          <p className="text-sm font-semibold uppercase tracking-widest text-sun">{t.home.heroKicker}</p>
          <h1 className="font-display text-4xl font-extrabold leading-none sm:text-6xl">{t.appName}</h1>
          <p className="max-w-xl text-lg text-white/80">{t.tagline}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button className="bg-court text-white hover:bg-court/90" nativeButton={false} render={<Link href="/organizer/new" />}>
              {t.home.organize}
            </Button>
            <Button variant="outline" className="border-white/40 bg-transparent text-white hover:bg-white/10 hover:text-white" nativeButton={false} render={<Link href="/signup" />}>
              {t.auth.signupTitle}
            </Button>
          </div>
        </div>
      </section>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8">
        {/* the session cookie and the filters are runtime data: read under <Suspense> */}
        <Suspense fallback={null}>
          <TournamentList searchParams={searchParams} />
        </Suspense>
      </main>
    </>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const fieldClass = "h-11 w-full rounded-lg border bg-card px-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

async function TournamentList({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  const { t, locale } = await getI18n();
  const query = await searchParams;
  const all = await listPublicTournaments();
  if (all.length === 0) return <p className="text-muted-foreground">{t.home.none}</p>;

  const filters = { q: one(query.q), sport: one(query.sport), venue: one(query.venue), status: one(query.status) };
  const groups = groupTournaments(filterTournaments(all, filters));
  const active = filters.q !== "" || filters.sport !== "" || filters.venue !== "" || filters.status !== "";

  return (
    <>
      {/* plain GET form: works without JavaScript, the filters live in the URL (shareable) */}
      <AutoFilterForm className="grid gap-3 rounded-2xl border bg-card p-4 shadow-sm sm:grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))_auto] sm:items-end">
        <label className="flex flex-col gap-1 text-sm font-semibold text-muted-foreground">
          {t.home.search}
          <input name="q" defaultValue={filters.q} placeholder={t.home.searchPlaceholder} className={fieldClass} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-semibold text-muted-foreground">
          {t.home.status}
          <select name="status" defaultValue={filters.status} className={fieldClass}>
            <option value="">{t.home.allStatuses}</option>
            {(["done", "running", "open"] as const).map((key) => <option key={key} value={key}>{t.home.groups[key]}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-semibold text-muted-foreground">
          {t.home.sport}
          <select name="sport" defaultValue={filters.sport} className={fieldClass}>
            <option value="">{t.home.allSports}</option>
            {distinct(all.map((x) => x.sport)).map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-semibold text-muted-foreground">
          {t.home.venue}
          <select name="venue" defaultValue={filters.venue} className={fieldClass}>
            <option value="">{t.home.allVenues}</option>
            {distinct(all.map((x) => x.venue)).map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        </label>
        <div className="flex gap-2 whitespace-nowrap">
          <noscript><Button type="submit" className="h-11 px-5">{t.home.apply}</Button></noscript>
          {active ? <Button variant="outline" className="h-11" nativeButton={false} render={<Link href="/" />}>{t.home.reset}</Button> : null}
        </div>
      </AutoFilterForm>

      {groups.length === 0 ? <p className="rounded-xl bg-muted p-8 text-center text-muted-foreground">{t.home.noResult}</p> : null}

      {groups.map((group) => (
        <section key={group.key} aria-labelledby={`g-${group.key}`} className="flex flex-col gap-3">
          <h2 id={`g-${group.key}`} className="flex items-baseline gap-2 font-display text-2xl font-bold">
            {t.home.groups[group.key]}
            <span className="text-base font-semibold text-muted-foreground">{group.items.length}</span>
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {group.items.map((item) => (
              <li key={item.slug}>
                <Link
                  href={`/t/${item.slug}`}
                  className="group flex h-full flex-col gap-3 rounded-2xl border bg-card p-4 shadow-sm transition hover:-translate-y-0.5 hover:border-court hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-muted-foreground">{item.sport}</span>
                    <StatusBadge status={item.status} />
                  </div>
                  <h3 className="font-display text-2xl font-bold leading-tight group-hover:text-court">{item.name}</h3>
                  <p className="text-sm text-muted-foreground">
                    {formatDate(item.startsAt, locale)}
                    {item.venue ? <><br />{item.venue}</> : null}
                  </p>
                  <div className="mt-auto flex flex-col gap-2 pt-1">
                    {item.matchesTotal > 0 ? (
                      <>
                        <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
                          <div className="h-full rounded-full bg-sun" style={{ width: `${Math.round((item.matchesDone / item.matchesTotal) * 100)}%` }} />
                        </div>
                        <p className="text-xs font-semibold text-muted-foreground">
                          {t.home.matchesPlayed.replace("{done}", String(item.matchesDone)).replace("{total}", String(item.matchesTotal))}
                          {item.teamsCount > 0 ? ` · ${t.home.teamsCount.replace("{n}", String(item.teamsCount))}` : ""}
                        </p>
                      </>
                    ) : item.teamsCount > 0 ? (
                      <p className="text-xs font-semibold text-muted-foreground">{t.home.teamsCount.replace("{n}", String(item.teamsCount))}</p>
                    ) : null}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
