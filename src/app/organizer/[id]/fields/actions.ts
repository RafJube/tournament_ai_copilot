"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireTournamentRole } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";

const base = (id: string) => `/organizer/${id}/fields`;
const addSchema = z.object({ tournamentId: z.guid(), name: z.string().trim().min(1).max(60) });
const toggleSchema = z.object({ tournamentId: z.guid(), fieldId: z.guid(), available: z.enum(["true", "false"]) });
const removeSchema = z.object({ tournamentId: z.guid(), fieldId: z.guid() });

export async function addField(formData: FormData) {
  const parsed = addSchema.safeParse({ tournamentId: formData.get("tournamentId"), name: formData.get("name") });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId, name } = parsed.data;
  await requireTournamentRole(tournamentId, "organizer");

  const supabase = await createClient();
  const { error } = await supabase.from("fields").insert({ tournament_id: tournamentId, name });
  if (error) redirect(`${base(tournamentId)}?error=${error.code === "23505" ? "fieldNameTaken" : "generic"}`);
  revalidatePath(base(tournamentId));
  redirect(base(tournamentId));
}

export async function setFieldAvailability(formData: FormData) {
  const parsed = toggleSchema.safeParse({
    tournamentId: formData.get("tournamentId"), fieldId: formData.get("fieldId"), available: formData.get("available"),
  });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId, fieldId, available } = parsed.data;
  await requireTournamentRole(tournamentId, "organizer");

  const supabase = await createClient();
  const { error } = await supabase.from("fields").update({ is_available: available === "true" }).eq("id", fieldId).eq("tournament_id", tournamentId);
  if (error) redirect(`${base(tournamentId)}?error=generic`);
  revalidatePath(base(tournamentId));
  redirect(base(tournamentId));
}

export async function removeField(formData: FormData) {
  const parsed = removeSchema.safeParse({ tournamentId: formData.get("tournamentId"), fieldId: formData.get("fieldId") });
  if (!parsed.success) redirect("/dashboard");
  const { tournamentId, fieldId } = parsed.data;
  await requireTournamentRole(tournamentId, "organizer");

  // matches on this field keep existing but lose their field (FK: on delete set null)
  const supabase = await createClient();
  const { error } = await supabase.from("fields").delete().eq("id", fieldId).eq("tournament_id", tournamentId);
  if (error) redirect(`${base(tournamentId)}?error=generic`);
  revalidatePath(base(tournamentId));
  redirect(base(tournamentId));
}
