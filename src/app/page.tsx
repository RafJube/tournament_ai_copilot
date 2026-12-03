import Link from "next/link";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { listPublicTournaments } from "@/lib/tournaments/public";

export default async function HomePage() {
  const { t } = await getI18n();
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-4 py-8">
      <section className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">{t.appName}</h1>
        <p className="text-muted-foreground">{t.tagline}</p>
        <div className="mt-2 flex gap-2">
          <Button nativeButton={false} render={<Link href="/login" />}>
            {t.auth.login}
          </Button>
          <Button variant="outline" nativeButton={false} render={<Link href="/signup" />}>
            {t.auth.signupTitle}
          </Button>
          <Button variant="outline" nativeButton={false} render={<Link href="/organizer/new" />}>
            {t.home.organize}
          </Button>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">{t.home.tournaments}</h2>
        {/* the session cookie is read by the data loader: runtime data goes under <Suspense> */}
        <Suspense fallback={null}>
          <TournamentList />
        </Suspense>
      </section>
    </main>
  );
}

async function TournamentList() {
  const { t, locale } = await getI18n();
  const tournaments = await listPublicTournaments();
  if (tournaments.length === 0) {
    return <p className="text-sm text-muted-foreground">{t.home.none}</p>;
  }
  return (
    <ul className="flex flex-col gap-2">
      {tournaments.map((tournament) => (
        <li key={tournament.slug}>
          <Link href={`/t/${tournament.slug}`} className="block rounded-lg border p-3 hover:bg-muted">
            <p className="font-medium">{tournament.name}</p>
            <p className="text-sm text-muted-foreground">
              {formatDate(tournament.startsAt, locale)}
              {tournament.venue ? ` · ${tournament.venue}` : ""}
            </p>
          </Link>
        </li>
      ))}
    </ul>
  );
}
