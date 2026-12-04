import Link from "next/link";
import { z } from "zod";
import { StatusBadge } from "@/components/tournament/status-badge";
import { formatDate } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { createClient } from "@/lib/supabase/server";

export type OrganizerSection = "teams" | "setup" | "schedule" | "tournament";

// The top of every organizer screen, laid out like the dashboard: a full-width navy band with the tournament (sport,
// big title, status label, date and venue) and the tabs inside it. It sits OUTSIDE <main> (full width).
export async function OrganizerNav({ params, current }: { params: Promise<{ id: string }>; current: OrganizerSection }) {
  const { t, locale } = await getI18n();
  const { id } = await params;
  if (!z.guid().safeParse(id).success) return null;
  const items: OrganizerSection[] = ["teams", "setup", "schedule", "tournament"];
  // the merged tabs open on their first screen: Terrains (setup), Tournoi (tournament)
  const path: Record<OrganizerSection, string> = { teams: "teams", setup: "fields", schedule: "schedule", tournament: "settings" };

  const supabase = await createClient();
  const { data } = await supabase.from("tournaments").select("name, slug, status, is_public, starts_at, venue, disciplines(name)").eq("id", id).maybeSingle();
  if (!data) return null;
  const discipline = Array.isArray(data.disciplines) ? data.disciplines[0] : data.disciplines;

  return (
    <header className="border-b-4 border-court bg-navy text-white">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 pt-6">
        <div className="flex flex-col gap-1">
          <p className="text-sm font-semibold uppercase tracking-widest text-sun">{discipline?.name ?? ""}</p>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-display text-3xl font-extrabold leading-none text-balance sm:text-4xl">{data.name}</h1>
            <StatusBadge status={data.status} onDark />
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-white/75">
            <p>
              {formatDate(data.starts_at, locale)}
              {data.venue ? ` · ${data.venue}` : ""}
            </p>
            {data.is_public && data.status !== "draft" ? (
              <Link href={`/t/${data.slug}`} className="font-semibold text-white underline underline-offset-4 hover:text-sun">
                {t.organizer.backToTournament}
              </Link>
            ) : null}
          </div>
        </div>
        <nav aria-label="Organizer" className="-mx-1 flex gap-1 overflow-x-auto">
          {items.map((key) => (
            <Link
              key={key}
              href={`/organizer/${id}/${path[key]}`}
              scroll={false}
              aria-current={key === current ? "page" : undefined}
              className={`flex min-h-11 shrink-0 items-center rounded-t-lg px-4 text-base font-semibold transition focus-visible:outline-2 focus-visible:outline-sun ${
                key === current ? "bg-background text-foreground" : "text-white/75 hover:bg-white/10 hover:text-white"
              }`}
            >
              {t.planning.nav[key]}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}
