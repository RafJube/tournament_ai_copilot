import { z } from "zod";
import { FormatSummary } from "@/components/organizer/format-summary";
import { loadPlanning } from "@/lib/organizer/load";

// The format finally used, at the very top of every organizer tab: the chosen AI proposal when there is one, otherwise the
// settings in force.
export async function ChosenFormat({ params, showEditLink = true }: { params: Promise<{ id: string }>; showEditLink?: boolean }) {
  const { id } = await params;
  if (!z.guid().safeParse(id).success) return null;
  const planning = await loadPlanning(id);
  return <FormatSummary tournamentId={id} planning={planning} showEditLink={showEditLink} />;
}
