import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { ChosenFormat } from "@/components/organizer/chosen-format";
import { OrganizerNav } from "@/components/organizer/organizer-nav";
import { requireTournamentRole } from "@/lib/auth/guards";
import { getI18n } from "@/lib/i18n/server";
import { FieldsSection } from "./fields-section";
import { FormatSection } from "./format-section";
import { PoolsSection } from "./pools-section";
import { SettingsSection } from "./settings-section";
import type { Query } from "./types";

// Two organizer tabs hold two screens each, as SUB-TABS:
//   "setup"      = Terrains | Poules       (routes /fields and /pools)
//   "tournament" = Tournoi | Format IA     (routes /settings and /format)
// A route shows ONE section; the actions of each section redirect to its own route.
export type GroupRoute = "fields" | "pools" | "settings" | "format";

const GROUPS: Record<"setup" | "tournament", GroupRoute[]> = { setup: ["fields", "pools"], tournament: ["settings", "format"] };

export function GroupPage({ params, searchParams, route }: { params: Promise<{ id: string }>; searchParams: Promise<Query>; route: GroupRoute }) {
  const group = route === "fields" || route === "pools" ? "setup" : "tournament";
  return (
    <>
      <Suspense fallback={null}>
        <OrganizerNav params={params} current={group} />
      </Suspense>
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-6">
        <Suspense fallback={null}>
          <ChosenFormat params={params} showEditLink={route !== "format"} />
        </Suspense>
        <Suspense fallback={null}>
          <Content params={params} searchParams={searchParams} route={route} group={group} />
        </Suspense>
      </main>
    </>
  );
}

async function Content({ params, searchParams, route, group }: { params: Promise<{ id: string }>; searchParams: Promise<Query>; route: GroupRoute; group: "setup" | "tournament" }) {
  const { t } = await getI18n();
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();
  await requireTournamentRole(id, "organizer");
  const query = await searchParams;

  return (
    <>
      <nav aria-label="Sub-sections" className="flex gap-1 border-b">
        {GROUPS[group].map((key) => (
          <Link
            key={key}
            href={`/organizer/${id}/${key}`}
            aria-current={key === route ? "page" : undefined}
            className={`-mb-px flex min-h-10 items-center border-b-2 px-4 text-base font-semibold transition ${
              key === route ? "border-court text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {t.planning.subtabs[key]}
          </Link>
        ))}
      </nav>
      {route === "fields" ? <FieldsSection id={id} query={query} own /> : null}
      {route === "pools" ? <PoolsSection id={id} query={query} own /> : null}
      {route === "settings" ? <SettingsSection id={id} query={query} own /> : null}
      {route === "format" ? <FormatSection id={id} query={query} own /> : null}
    </>
  );
}
