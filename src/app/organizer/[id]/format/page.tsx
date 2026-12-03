import { TournamentStatusBadge } from "@/components/tournament/status-badge";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { resolveRules } from "@/domain/rules";
import { FormatSyncNotice } from "@/components/organizer/format-sync";
import { OrganizerNav } from "@/components/organizer/organizer-nav";
import { Button } from "@/components/ui/button";
import { requireTournamentRole } from "@/lib/auth/guards";
import { FORMAT_ERROR_KEYS, storedResultSchema, type StoredResult } from "@/lib/formats/pipeline";
import { getI18n } from "@/lib/i18n/server";
import { loadPlanning } from "@/lib/organizer/load";
import { createClient } from "@/lib/supabase/server";
import { canEditTournament, isFormatLocked } from "@/lib/tournaments/schemas";
import { chooseProposal, generateProposals } from "./actions";

export default function FormatPage({ params, searchParams }: PageProps<"/organizer/[id]/format">) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6">
      <Suspense fallback={null}>
        <Content params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const hours = (minutes: number) => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;

async function Content({
  params,
  searchParams,
}: {
  params: PageProps<"/organizer/[id]/format">["params"];
  searchParams: PageProps<"/organizer/[id]/format">["searchParams"];
}) {
  const { t } = await getI18n();
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();
  await requireTournamentRole(id, "organizer");
  const query = await searchParams;
  const f = t.organizer.format;

  const supabase = await createClient();
  const [{ data: tournament }, { data: isAdmin }, { data: latest }] = await Promise.all([
    supabase.from("tournaments").select("name, status, format_description, discipline_id").eq("id", id).maybeSingle(),
    supabase.rpc("is_platform_admin"),
    supabase
      .from("format_proposal_requests")
      .select("id, status, result, chosen_index, created_at")
      .eq("tournament_id", id)
      .eq("status", "done")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (!tournament) notFound();
  const { data: sport } = await supabase.from("disciplines").select("default_rules").eq("id", tournament.discipline_id).maybeSingle();

  const planning = await loadPlanning(id);
  const locked = isFormatLocked(tournament.status);
  const canEdit = !locked && canEditTournament(tournament.status, isAdmin === true);
  const errorKey = FORMAT_ERROR_KEYS.find((key) => key === query.error);
  const parsed = latest ? storedResultSchema.safeParse(latest.result) : null;
  const result: StoredResult | null = parsed?.success ? parsed.data : null;
  const label = (key: string) => (f.settingLabels as Record<string, string>)[key] ?? key;

  // readable settings of a proposal: the sport defaults completed by the proposal (what would really apply)
  const describe = (overrides: StoredResult["accepted"][number]["overrides"]) => {
    try {
      const rules = resolveRules(sport?.default_rules, overrides);
      const scoring = (rules.scoring ?? {}) as Record<string, unknown>;
      const parts: string[] = [
        `${label("pool_count")} : ${rules.pool_count}`,
        `${label("match_duration_minutes")} : ${rules.match_duration_minutes}`,
        `${label("break_minutes")} : ${rules.break_minutes}`,
      ];
      for (const key of ["sets_to_win", "points_per_set", "points_to_win"] as const) {
        if (typeof scoring[key] === "number") parts.push(`${label(`scoring.${key}`)} : ${scoring[key]}`);
      }
      return parts;
    } catch {
      return [];
    }
  };
  // what the AI understood: ONLY the settings it extracted from the description, not the sport defaults
  const interpretedParts: string[] = [];
  if (result) {
    const { scoring, ...flat } = result.interpreted.rules;
    for (const [key, value] of Object.entries(flat)) interpretedParts.push(`${label(key)} : ${value}`);
    for (const [key, value] of Object.entries(scoring ?? {})) interpretedParts.push(`${label(`scoring.${key}`)} : ${value}`);
  }
  const violatedLabels = result ? result.interpreted_violations.map((v) => label(v.key)).join(", ") : "";

  return (
    <>
      <OrganizerNav id={id} current="format" />
      <header>
        <h1 className="text-xl font-semibold">{f.title}</h1>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">{tournament.name} <TournamentStatusBadge tournamentId={id} /></p>
        {locked ? null : <p className="mt-2 text-sm text-muted-foreground">{f.intro}</p>}
      </header>

      {query.generated === "1" ? (
        <p role="status" className="rounded-lg border p-3 text-sm">{f.generated}</p>
      ) : null}
      {query.chosen === "1" ? (
        <p role="status" className="rounded-lg border p-3 text-sm">{f.appliedOk}</p>
      ) : null}
      {query.planned === "1" ? (
        <p role="status" className="rounded-lg border p-3 text-sm">{f.planningApplied}</p>
      ) : null}
      {errorKey ? (
        <p role="alert" className="text-sm text-destructive">{f.errors[errorKey]}</p>
      ) : null}
      {/* the platform admin is told why an AI answer was refused (field paths only, no content, no secret) */}
      {errorKey === "badOutput" && isAdmin === true && typeof query.why === "string" ? (
        <p className="break-words text-xs text-muted-foreground">{f.technicalDetail} {query.why.slice(0, 300)}</p>
      ) : null}
      {/* the platform admin is told which setting is missing (names only, never values) */}
      {errorKey === "notConfigured" && isAdmin === true && (query.detail === "url" || query.detail === "secret") ? (
        <p className="text-sm text-muted-foreground">{query.detail === "url" ? f.configUrl : f.configSecret}</p>
      ) : null}

      <section className="flex flex-col gap-2 rounded-lg border p-4">
        <h2 className="font-medium">{f.wish}</h2>
        {tournament.format_description ? (
          <p className="whitespace-pre-wrap text-sm">{tournament.format_description}</p>
        ) : (
          <p className="text-sm text-muted-foreground">{f.noWish}</p>
        )}
        <Link href={`/organizer/${id}/settings`} className="text-sm underline underline-offset-4">
          {f.editWish}
        </Link>
      </section>

      {locked ? null : <FormatSyncNotice tournamentId={id} planning={planning} canApply={canEdit} showInSync={query.planned === "1"} />}

      {locked ? null : canEdit ? (
        <form action={generateProposals} className="flex flex-col gap-2">
          <input type="hidden" name="tournamentId" value={id} />
          <div>
            <Button type="submit">{f.generate}</Button>
          </div>
          <p className="text-xs text-muted-foreground">{f.generateHelp}</p>
        </form>
      ) : (
        <p className="text-sm text-muted-foreground">{f.readOnly}</p>
      )}

      {locked && result && latest?.chosen_index != null && result.accepted[latest.chosen_index] ? (
        <section className="flex flex-col gap-3">
          <h2 className="font-medium">{f.retainedTitle}</h2>
          {(() => {
            const proposal = result.accepted[latest.chosen_index];
            return (
              <div className="flex flex-col gap-3 rounded-lg border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-medium">{proposal.title}</h3>
                  <span className="rounded-full border px-2 py-0.5 text-xs">{f.chosen}</span>
                </div>
                <p className="text-sm">{proposal.summary}</p>
                <ul className="list-disc pl-5 text-sm">
                  {describe(proposal.overrides).map((part) => (
                    <li key={part}>{part}</li>
                  ))}
                </ul>
                <p className="text-sm text-muted-foreground">
                  {proposal.feasibility.matchCount} {f.matches} · {proposal.feasibility.poolSizes.join(" / ")} · {f.forTeams.replace("{teams}", String(proposal.feasibility.teams))}
                </p>
              </div>
            );
          })()}
        </section>
      ) : locked ? (
        <p className="text-sm text-muted-foreground">{f.noneRetained}</p>
      ) : result ? (
        <>
          <section className="flex flex-col gap-2">
            <h2 className="font-medium">{f.interpretedTitle}</h2>
            {interpretedParts.length > 0 ? (
              <ul className="list-disc pl-5 text-sm">
                {interpretedParts.map((part) => (
                  <li key={part}>{part}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">{result.interpretation_omitted && result.interpreted.notes.length === 0 ? f.interpretedOmitted : f.interpretedNone}</p>
            )}
            {result.interpreted.notes.length > 0 ? (
              <ul className="list-disc pl-5 text-sm text-muted-foreground">
                {result.interpreted.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            ) : null}
            {violatedLabels ? (
              <p className="text-sm text-amber-600 dark:text-amber-400">{f.outOfLimits.replace("{settings}", violatedLabels)}</p>
            ) : null}
          </section>

          <section className="flex flex-col gap-4">
            <h2 className="font-medium">{f.proposalsTitle}</h2>
            <ul className="flex flex-col gap-4">
              {result.accepted.map((proposal, index) => (
                <li key={`${proposal.title}-${index}`} className="flex flex-col gap-3 rounded-lg border p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-medium">{proposal.title}</h3>
                    <span className="rounded-full border px-2 py-0.5 text-xs">{f.fit[proposal.wish_fit]}</span>
                  </div>
                  <p className="text-sm">{proposal.summary}</p>
                  <ul className="list-disc pl-5 text-sm">
                    {describe(proposal.overrides).map((part) => (
                      <li key={part}>{part}</li>
                    ))}
                  </ul>
                  <p className="text-sm text-muted-foreground">
                    {proposal.feasibility.matchCount} {f.matches} · {f.estimated} {hours(proposal.feasibility.totalMinutes)} · {proposal.feasibility.poolSizes.join(" / ")} · {f.forTeams.replace("{teams}", String(proposal.feasibility.teams))}
                  </p>
                  {proposal.feasibility.budgetMinutes !== null && proposal.feasibility.budgetMinutes !== undefined ? (
                    proposal.feasibility.overrunMinutes > 0 ? (
                      <p className="text-sm font-medium text-amber-700 dark:text-amber-400">
                        {f.overBudget.replace("{over}", hours(proposal.feasibility.overrunMinutes)).replace("{budget}", hours(proposal.feasibility.budgetMinutes))}
                      </p>
                    ) : (
                      <p className="text-sm font-medium text-green-700 dark:text-green-400">
                        {f.fitsBudget.replace("{budget}", hours(proposal.feasibility.budgetMinutes))}
                      </p>
                    )
                  ) : null}
                  {proposal.deviations.length > 0 ? (
                    <div className="text-sm">
                      <p className="font-medium">{f.deviations}</p>
                      <ul className="list-disc pl-5 text-muted-foreground">
                        {proposal.deviations.map((d) => (
                          <li key={d}>{d}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {proposal.adjustments.length > 0 ? (
                    <div className="text-sm">
                      <p className="font-medium">{f.adjustments}</p>
                      <ul className="list-disc pl-5 text-muted-foreground">
                        {proposal.adjustments.map((a) => (
                          <li key={`${a.key}-${a.reason}`}>
                            {label(a.key)} : {a.from} → {a.to} ({f.reasons[a.reason]})
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {latest?.chosen_index === index ? (
                    <p className="text-sm font-medium">{f.chosen}</p>
                  ) : canEdit ? (
                    <form action={chooseProposal}>
                      <input type="hidden" name="tournamentId" value={id} />
                      <input type="hidden" name="requestId" value={latest?.id} />
                      <input type="hidden" name="index" value={index} />
                      <Button type="submit" variant="outline">{f.choose}</Button>
                    </form>
                  ) : null}
                </li>
              ))}
            </ul>
            {result.rejected_count + result.duplicates > 0 ? (
              <p className="text-xs text-muted-foreground">
                {f.droppedNote.replace("{count}", String(result.rejected_count + result.duplicates))}
              </p>
            ) : null}
            <p className="text-xs text-muted-foreground">{f.applyNote}</p>
          </section>
        </>
      ) : null}
    </>
  );
}
