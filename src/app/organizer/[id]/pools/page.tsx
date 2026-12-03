import { TournamentStatusBadge } from "@/components/tournament/status-badge";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { MAX_POOLS } from "@/domain";
import { OrganizerNav } from "@/components/organizer/organizer-nav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requireTournamentRole } from "@/lib/auth/guards";
import { getI18n } from "@/lib/i18n/server";
import { loadPlanning } from "@/lib/organizer/load";
import { FormatSummary } from "@/components/organizer/format-summary";
import { PoolsBoard } from "@/components/organizer/pools-board";
import { FormatSyncNotice } from "@/components/organizer/format-sync";
import { clearScheduleFromPools, generatePools, saveTeamsLayout, savePoolCount } from "./actions";

export default function PoolsPage({ params, searchParams }: PageProps<"/organizer/[id]/pools">) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6">
      <Suspense fallback={null}>
        <Content params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}


async function Content({ params, searchParams }: { params: PageProps<"/organizer/[id]/pools">["params"]; searchParams: PageProps<"/organizer/[id]/pools">["searchParams"] }) {
  const { t } = await getI18n();
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();
  await requireTournamentRole(id, "organizer");

  const query = await searchParams;
  const errorKey = (Object.keys(t.planning.errors) as (keyof typeof t.planning.errors)[]).find((k) => k === query.error);
  const planning = await loadPlanning(id);
  const { tournament, pools, teams, matches } = planning;
  if (!tournament) notFound();

  const rawCount = (tournament.rules as Record<string, unknown> | null)?.pool_count;
  const poolCount = typeof rawCount === "number" && rawCount >= 1 ? rawCount : 1;
  const accepted = teams.filter((team) => team.status === "accepted");
  const locked = matches.length > 0;
  const poolsKey = pools.map((p) => p.id).join(",");

  return (
    <>
      <OrganizerNav id={id} current="pools" />
      <header>
        <h1 className="text-xl font-semibold">{t.planning.pools.title}</h1>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">{tournament.name} <TournamentStatusBadge tournamentId={id} /></p>
      </header>
      <FormatSummary tournamentId={id} planning={planning} />
      <FormatSyncNotice tournamentId={id} planning={planning} />

      {errorKey ? (
        <p role="alert" className="rounded-lg border border-destructive/50 p-3 text-sm text-destructive">{t.planning.errors[errorKey]}</p>
      ) : null}
      {locked ? (
        <section className="flex flex-col gap-3 rounded-lg border border-amber-500/60 p-4" aria-label={t.planning.pools.lockedBanner.title}>
          <h2 className="font-medium">{t.planning.pools.lockedBanner.title}</h2>
          <p className="text-sm">{t.planning.pools.lockedBanner.text.replace("{count}", String(matches.length))}</p>
          <form action={clearScheduleFromPools} className="flex flex-col gap-3">
            <input type="hidden" name="tournamentId" value={id} />
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="confirm" value="yes" required className="mt-0.5 size-4" />
              <span>{t.planning.pools.lockedBanner.confirm.replace("{count}", String(matches.length))}</span>
            </label>
            <div>
              <Button type="submit" variant="outline">{t.planning.pools.lockedBanner.action}</Button>
            </div>
          </form>
        </section>
      ) : null}

      <form action={savePoolCount} className="flex items-end gap-2">
        <input type="hidden" name="tournamentId" value={id} />
        <div className="flex flex-col gap-2">
          <Label htmlFor="poolCount">{t.planning.pools.count}</Label>
          <Input key={poolCount} id="poolCount" name="poolCount" type="number" min={1} max={MAX_POOLS} defaultValue={poolCount} className="w-24" required />
        </div>
        <Button type="submit" variant="outline">{t.planning.pools.save}</Button>
      </form>

      <form action={generatePools} className="flex flex-col gap-2">
        <input type="hidden" name="tournamentId" value={id} />
        <p className="text-sm text-muted-foreground">{t.planning.pools.help}</p>
        <div><Button type="submit" disabled={locked}>{t.planning.pools.generate}</Button></div>
      </form>

      {accepted.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.planning.pools.noTeams}</p>
      ) : (
        <PoolsBoard
          version={`${poolsKey}|${accepted.map((team) => `${team.id}:${team.pool_id ?? ""}:${team.pool_position ?? ""}`).join(",")}`}
          tournamentId={id}
          pools={pools.map((p) => ({ id: p.id, name: p.name }))}
          teams={accepted.map((team) => ({ id: team.id, name: team.name, pool_id: team.pool_id, pool_position: team.pool_position }))}
          locked={locked}
          save={saveTeamsLayout}
          labels={{ ...t.planning.pools.board, matchesExist: t.planning.errors.matchesExist, locked: t.planning.pools.lockedHelp }}
        />
      )}
    </>
  );
}
