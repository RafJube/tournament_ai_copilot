import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { OrganizerNav } from "@/components/organizer/organizer-nav";
import { requireTournamentRole } from "@/lib/auth/guards";
import { FieldsSection } from "./fields-section";
import { FormatSection } from "./format-section";
import { PoolsSection } from "./pools-section";
import { SettingsSection } from "./settings-section";
import type { Query } from "./types";

// Two organizer tabs bring two former screens each:
//   "setup"      = Terrains + Poules     (routes /fields and /pools)
//   "tournament" = Tournoi + Format IA   (routes /settings and /format)
// Every old route still exists (the actions redirect to them); the route only decides which section shows the URL messages.
export type GroupRoute = "fields" | "pools" | "settings" | "format";

export function GroupPage({ params, searchParams, route }: { params: Promise<{ id: string }>; searchParams: Promise<Query>; route: GroupRoute }) {
  const group = route === "fields" || route === "pools" ? "setup" : "tournament";
  return (
    <>
      <Suspense fallback={null}>
        <OrganizerNav params={params} current={group} />
      </Suspense>
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-6">
        <Suspense fallback={null}>
          <Content params={params} searchParams={searchParams} route={route} />
        </Suspense>
      </main>
    </>
  );
}

async function Content({ params, searchParams, route }: { params: Promise<{ id: string }>; searchParams: Promise<Query>; route: GroupRoute }) {
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();
  await requireTournamentRole(id, "organizer");
  const query = await searchParams;

  const group = route === "fields" || route === "pools" ? "setup" : "tournament";
  return (
    <>
      {group === "setup" ? (
        <>
          <FieldsSection id={id} query={query} own={route === "fields"} />
          <PoolsSection id={id} query={query} own={route === "pools"} />
        </>
      ) : (
        <>
          <SettingsSection id={id} query={query} own={route === "settings"} />
          <FormatSection id={id} query={query} own={route === "format"} />
        </>
      )}
    </>
  );
}
