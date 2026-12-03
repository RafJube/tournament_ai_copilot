"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/guards";
import { getI18n } from "@/lib/i18n/server";
import { createClient } from "@/lib/supabase/server";
import { registrationSchema, teamErrorKey } from "@/lib/teams/schemas";

export type RegisterState = { error?: string };

export async function registerTeam(slug: string, _prev: RegisterState, formData: FormData): Promise<RegisterState> {
  const { t } = await getI18n();
  // identity comes from the server session, never from the form
  const user = await requireUser(`/t/${slug}/register`);

  const parsed = registrationSchema.safeParse({
    name: formData.get("name"),
    contactEmail: formData.get("contactEmail"),
  });
  if (!parsed.success) return { error: t.teams.errors.invalid };

  const supabase = await createClient();
  const { data: tournament } = await supabase.from("tournaments").select("id").eq("slug", slug).maybeSingle();
  if (!tournament) return { error: t.teams.errors.generic };

  // RLS + teams_guard re-check: manager_id must be the caller, status 'pending', tournament 'open'
  const { error } = await supabase.from("teams").insert({
    tournament_id: tournament.id,
    manager_id: user.id,
    name: parsed.data.name,
    contact_email: parsed.data.contactEmail,
  });
  if (error) return { error: t.teams.errors[teamErrorKey(error)] };

  redirect("/dashboard?registered=1");
}
