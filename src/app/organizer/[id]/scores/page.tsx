import { redirect } from "next/navigation";
import { z } from "zod";

// Planning and Scores are one page now ("Les matchs"): old links and bookmarks land there.
export default async function ScoresPage({ params }: PageProps<"/organizer/[id]/scores">) {
  const { id } = await params;
  redirect(z.guid().safeParse(id).success ? `/organizer/${id}/schedule` : "/dashboard");
}
