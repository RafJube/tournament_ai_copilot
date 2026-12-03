import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { ChatWidget } from "@/components/tournament/chat-widget";
import { LiveRefresh } from "@/components/tournament/live-refresh";
import { Schedule } from "@/components/tournament/schedule";
import { Teams } from "@/components/tournament/teams";
import { formatDate } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { getPublicTournament } from "@/lib/tournaments/public";

export default function TournamentPage({ params }: PageProps<"/t/[slug]">) {
  // params and the session cookie are runtime data: read them under <Suspense> (Cache Components)
  return (
    <main className="mx-auto flex flex-1 w-full max-w-2xl flex-col gap-8 px-4 py-6">
      <Suspense fallback={null}>
        <TournamentContent params={params} />
      </Suspense>
    </main>
  );
}

async function TournamentContent({ params }: { params: PageProps<"/t/[slug]">["params"] }) {
  const { t, locale } = await getI18n();
  const { slug } = await params;
  const tournament = await getPublicTournament(slug);
  if (!tournament) notFound();
  const chatUrl = process.env.NEXT_PUBLIC_N8N_CHAT_URL || null;

  return (
    <>
      <header className="flex flex-col gap-1">
        <p className="text-sm text-muted-foreground">
          {tournament.discipline} · {t.tournament.status[tournament.status]}
        </p>
        <h1 className="text-2xl font-semibold">{tournament.name}</h1>
        <p className="text-sm text-muted-foreground">
          {formatDate(tournament.startsAt, locale)}
          {tournament.venue ? ` · ${tournament.venue}` : ""}
        </p>
        {tournament.status === "open" ? (
          <div className="mt-3">
            <Button nativeButton={false} render={<Link href={`/t/${tournament.slug}/register`} />}>
              {t.teams.register}
            </Button>
          </div>
        ) : null}
      </header>

      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-medium">{t.tournament.schedule}</h2>
          <LiveRefresh tournamentId={tournament.id} liveLabel={t.tournament.live} />
        </div>
        <Schedule pools={tournament.pools} matches={tournament.matches} />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">{t.tournament.teams}</h2>
        <Teams pools={tournament.pools} unassignedTeams={tournament.unassignedTeams} />
      </section>

      {/* the chat is optional: without NEXT_PUBLIC_N8N_CHAT_URL (or if n8n is down) the page works as before */}
      {chatUrl ? <ChatWidget webhookUrl={chatUrl} tournamentSlug={tournament.slug} locale={locale} labels={t.chat} /> : null}
    </>
  );
}
