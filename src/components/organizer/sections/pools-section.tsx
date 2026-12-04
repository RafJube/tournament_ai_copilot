import type { Query, SectionProps } from "./types";
import { notFound } from "next/navigation";
import { MAX_POOLS, isStartedMatch, missingTeamCount } from "@/domain";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getI18n } from "@/lib/i18n/server";
import { loadPlanning } from "@/lib/organizer/load";
import { RoundsDetail } from "@/components/organizer/rounds-detail";
import { loadRoundsOverview } from "@/lib/organizer/rounds";
import { PoolsBoard } from "@/components/organizer/pools-board";
import { clearScheduleFromPools, generatePools, saveTeamsLayout, savePoolCount } from "@/app/organizer/[id]/pools/actions";

export async function PoolsSection({ id, query: rawQuery, own }: SectionProps) {
  const { t } = await getI18n();

  const query: Query = own ? rawQuery : {};
  const errorKey = (Object.keys(t.planning.errors) as (keyof typeof t.planning.errors)[]).find((k) => k === query.error);
  const planning = await loadPlanning(id);
  const { tournament, pools, teams, matches } = planning;
  if (!tournament) notFound();

  const rawCount = (tournament.rules as Record<string, unknown> | null)?.pool_count;
  const poolCount = typeof rawCount === "number" && rawCount >= 1 ? rawCount : 1;
  const accepted = teams.filter((team) => team.status === "accepted");
  const missing = missingTeamCount(tournament.capacity, accepted.filter((team) => !team.is_placeholder).length);
  const locked = matches.length > 0;
  const started = matches.some((m) => isStartedMatch(m.status)); // played or under way: the schedule can no longer be deleted
  const poolsKey = pools.map((p) => p.id).join(",");
  const overview = await loadRoundsOverview(planning);
  const multiRound = overview.plan.length > 1;

  return (
    <>
      {multiRound ? <h2 className="font-display text-2xl font-bold">{t.planning.finals.roundTitle.replace("{n}", "1")} · {t.planning.finals.tourPools}</h2> : null}
      {errorKey ? (
        <p role="alert" className="rounded-lg border border-destructive/50 p-3 text-sm text-destructive">{t.planning.errors[errorKey]}</p>
      ) : null}
      {started ? (
        <section className="flex flex-col gap-1 rounded-lg border p-4" aria-label={t.planning.pools.frozenBanner.title}>
          <h2 className="font-medium">{t.planning.pools.frozenBanner.title}</h2>
          <p className="text-sm text-muted-foreground">{t.planning.pools.frozenBanner.text}</p>
        </section>
      ) : locked ? (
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
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={locked}>{t.planning.pools.generate}</Button>
          {missing > 0 ? <Button type="submit" name="fill" value="empty" variant="outline" disabled={locked}>{t.planning.pools.generateFilled.replace("{missing}", String(missing)).replace("{capacity}", String(tournament.capacity))}</Button> : null}
        </div>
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
      <RoundsDetail planning={planning} overview={overview} />
    </>
  );
}
