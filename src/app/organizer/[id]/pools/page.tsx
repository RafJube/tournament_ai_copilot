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
import { FormatSyncNotice } from "@/components/organizer/format-sync";
import { generatePools, moveTeam, savePoolCount } from "./actions";

export default function PoolsPage({ params, searchParams }: PageProps<"/organizer/[id]/pools">) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6">
      <Suspense fallback={null}>
        <Content params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const selectClass = "h-8 rounded-md border bg-background px-2 text-sm";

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

  return (
    <>
      <OrganizerNav id={id} current="pools" />
      <header>
        <h1 className="text-xl font-semibold">{t.planning.pools.title}</h1>
        <p className="text-sm text-muted-foreground">{tournament.name}</p>
      </header>
      <FormatSyncNotice tournamentId={id} planning={planning} />

      {errorKey ? (
        <p role="alert" className="rounded-lg border border-destructive/50 p-3 text-sm text-destructive">{t.planning.errors[errorKey]}</p>
      ) : null}
      {locked ? <p className="rounded-lg border p-3 text-sm">{t.planning.pools.lockedHelp}</p> : null}

      <form action={savePoolCount} className="flex items-end gap-2">
        <input type="hidden" name="tournamentId" value={id} />
        <div className="flex flex-col gap-2">
          <Label htmlFor="poolCount">{t.planning.pools.count}</Label>
          <Input id="poolCount" name="poolCount" type="number" min={1} max={MAX_POOLS} defaultValue={poolCount} className="w-24" required />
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
        <ul className="flex flex-col gap-2">
          {accepted.map((team) => (
            <li key={team.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
              <p className="font-medium">{team.name}</p>
              <form action={moveTeam} className="flex items-center gap-2">
                <input type="hidden" name="tournamentId" value={id} />
                <input type="hidden" name="teamId" value={team.id} />
                <select name="poolId" defaultValue={team.pool_id ?? ""} aria-label={t.planning.pools.moveTo} disabled={locked} className={selectClass}>
                  <option value="">{t.planning.pools.noPool}</option>
                  {pools.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <Button type="submit" size="sm" variant="outline" disabled={locked}>{t.planning.pools.move}</Button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
