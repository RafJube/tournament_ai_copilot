import type { Query, SectionProps } from "./types";
import Link from "next/link";
import { notFound } from "next/navigation";
import { effectiveRounds } from "@/domain/rounds";
import { describeRounds } from "@/lib/organizer/roundsText";
import { resolveRules } from "@/domain/rules";
import { FormatSyncNotice } from "@/components/organizer/format-sync";
import { Button } from "@/components/ui/button";
import { PendingSubmit } from "@/components/ui/pending-submit";
import { FORMAT_ERROR_KEYS, storedResultSchema, type StoredResult } from "@/lib/formats/pipeline";
import { getI18n } from "@/lib/i18n/server";
import { loadPlatformSettings } from "@/lib/platform/settings";
import { loadPlanning } from "@/lib/organizer/load";
import { createClient } from "@/lib/supabase/server";
import { canEditTournament, isFormatLocked } from "@/lib/tournaments/schemas";
import { chooseProposal, generateProposals } from "@/app/organizer/[id]/format/actions";

const hours = (minutes: number) => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;

export async function FormatSection({ id, query: rawQuery, own }: SectionProps) {
  const { t } = await getI18n();
  const query: Query = own ? rawQuery : {};
  const f = t.organizer.format;
  const proposalCount = (await loadPlatformSettings()).aiProposalCount; // Admin > Config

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
      const plan = effectiveRounds(rules.rounds, rules.pool_count);
      if (plan.length > 1) parts.push(`${label("rounds")} : ${plan.length} (${describeRounds(plan, t.planning.finals)})`);
      return parts;
    } catch {
      return [];
    }
  };
  // what the AI understood: ONLY the settings it extracted from the description, not the sport defaults
  const interpretedParts: string[] = [];
  if (result) {
    const wishedTournament = result.interpreted.tournament;
    if (wishedTournament.capacity !== undefined) interpretedParts.push(`${f.fieldNames.capacity} : ${wishedTournament.capacity}`);
    if (wishedTournament.starts_at) interpretedParts.push(`${f.fieldNames.starts_at} : ${wishedTournament.starts_at.replace("T", " ")}`);
    if (wishedTournament.ends_at) interpretedParts.push(`${f.fieldNames.ends_at} : ${wishedTournament.ends_at.replace("T", " ")}`);
    const { scoring, rounds: interpretedRounds, ...flat } = result.interpreted.rules;
    for (const [key, value] of Object.entries(flat)) interpretedParts.push(`${label(key)} : ${value}`);
    if (interpretedRounds) {
      if (interpretedRounds.count !== undefined) interpretedParts.push(`${label("rounds")} : ${interpretedRounds.count}`);
      (interpretedRounds.list ?? []).forEach((r, i) => {
        const bits = [r.type === "pools" ? t.planning.finals.tourPools : r.type === "knockout" ? t.planning.finals.tourKnockout : null, r.pools ? `${r.pools} ${label("pool_count").toLowerCase()}` : null, r.qualifiers ? `${r.qualifiers} ${t.organizer.create.rounds.qualifiers.toLowerCase()}` : null, r.brackets ? `${r.brackets} ${t.organizer.create.rounds.brackets.toLowerCase()}` : null, r.size ? (t.organizer.create.rounds.sizes as Record<string, string>)[String(r.size)] ?? String(r.size) : null].filter(Boolean);
        if (bits.length > 0) interpretedParts.push(`${t.planning.finals.roundTitle.replace("{n}", String(i + 1))} : ${bits.join(", ")}`);
      });
    }
    for (const [key, value] of Object.entries(scoring ?? {})) interpretedParts.push(`${label(`scoring.${key}`)} : ${value}`);
  }
  const violatedLabels = result ? result.interpreted_violations.map((v) => label(v.key)).join(", ") : "";

  return (
    <>

      {query.generated === "1" ? (
        <p role="status" className="rounded-lg border p-3 text-sm">{f.generated}</p>
      ) : null}
      {query.chosen === "1" ? (
        <p role="status" className="rounded-lg border p-3 text-sm">{f.appliedOk}</p>
      ) : null}
      {typeof query.corrected === "string" && query.corrected ? (
        <p role="status" className="rounded-lg border border-amber-500/60 p-3 text-sm">
          {f.corrected.replace("{fields}", query.corrected.split(",").map((k) => (f.fieldNames as Record<string, string>)[k] ?? k).join(", "))}
        </p>
      ) : null}
      {typeof query.kept === "string" && query.kept ? (
        <p role="status" className="rounded-lg border p-3 text-sm">
          {f.kept.replace("{fields}", query.kept.split(",").map((k) => (f.fieldNames as Record<string, string>)[k] ?? k).join(", "))}
        </p>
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
          <PendingSubmit pendingLabel={f.generating} pendingHint={f.generatingHint}>{f.generate.replace("{n}", String(proposalCount))}</PendingSubmit>
          <p className="text-xs text-muted-foreground">{f.generateHelp}</p>
        </form>
      ) : (
        <p className="text-sm text-muted-foreground">{f.readOnly}</p>
      )}

      {locked && result && latest?.chosen_index != null && result.accepted[latest.chosen_index] ? null : locked ? (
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
            {interpretedParts.length > 0 ? <p className="text-xs text-muted-foreground">{f.wishWins}</p> : null}
            {violatedLabels ? (
              <p className="text-sm text-amber-600 dark:text-amber-400">{f.outOfLimits.replace("{settings}", violatedLabels)}</p>
            ) : null}
          </section>

          <section className="flex flex-col gap-4">
            <h2 className="font-medium">{f.proposalsTitle}</h2>
            <ul className="flex flex-col gap-4">
              {result.accepted.map((proposal, index) => (
                <li
                  key={`${proposal.title}-${index}`}
                  className={`flex flex-col gap-3 rounded-lg border p-4 ${latest?.chosen_index === index ? "border-2 border-court bg-court/5 shadow-sm ring-2 ring-court/20" : latest?.chosen_index != null ? "opacity-80" : ""}`}
                >
                  {latest?.chosen_index === index ? (
                    <p className="-mt-1 flex items-center gap-1.5 text-sm font-bold text-court">
                      <span className="flex size-5 items-center justify-center rounded-full bg-court text-xs text-white" aria-hidden>✓</span>
                      {f.chosen}
                    </p>
                  ) : null}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className={latest?.chosen_index === index ? "font-display text-xl font-bold" : "font-medium"}>{proposal.title}</h3>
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
                  {latest?.chosen_index === index ? null : canEdit ? (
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
