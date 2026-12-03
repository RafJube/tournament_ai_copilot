import { notFound, redirect } from "next/navigation";
import { z } from "zod";

// The organizer hub is the registrations screen.
export default async function OrganizerIndex({ params }: PageProps<"/organizer/[id]">) {
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();
  redirect(`/organizer/${id}/teams`);
}
