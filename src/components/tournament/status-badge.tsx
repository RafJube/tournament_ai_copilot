import { getI18n } from "@/lib/i18n/server";
import { createClient } from "@/lib/supabase/server";

export type TournamentStatus = "draft" | "open" | "running" | "done";
const isStatus = (s: unknown): s is TournamentStatus => s === "draft" || s === "open" || s === "running" || s === "done";

// colour + label of a tournament's state: upcoming (registrations open), running, finished (and draft for organizers)
const STYLE: Record<TournamentStatus, string> = {
  draft: "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  open: "border-blue-500/50 bg-blue-500/10 text-blue-700 dark:text-blue-300",
  running: "border-green-600/50 bg-green-600/10 text-green-700 dark:text-green-300",
  done: "border-muted-foreground/40 bg-muted text-muted-foreground",
};

// on the navy header bands the translucent styles above are hard to read: solid colours there
const STYLE_ON_DARK: Record<TournamentStatus, string> = {
  draft: "border-transparent bg-amber-400 text-navy",
  open: "border-transparent bg-sky-300 text-navy",
  running: "border-transparent bg-green-400 text-navy",
  done: "border-transparent bg-white/85 text-navy",
};

export async function StatusBadge({ status, onDark = false }: { status: string | null | undefined; onDark?: boolean }) {
  if (!isStatus(status)) return null;
  const { t } = await getI18n();
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-bold ${onDark ? STYLE_ON_DARK[status] : STYLE[status]}`}>
      {status === "running" ? <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-green-600" /> : null}
      {t.tournament.badge[status]}
    </span>
  );
}

// for pages that only know the tournament id (organizer screens): reads the status as the signed-in user (RLS)
export async function TournamentStatusBadge({ tournamentId }: { tournamentId: string }) {
  const supabase = await createClient();
  const { data } = await supabase.from("tournaments").select("status").eq("id", tournamentId).maybeSingle();
  return <StatusBadge status={data?.status} />;
}
