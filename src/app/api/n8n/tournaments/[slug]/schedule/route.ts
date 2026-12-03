import { authorize, json, parseLocale, parseTeam, slugSchema } from "@/lib/n8n/guard";
import { serializeSchedule } from "@/lib/n8n/serialize";
import { createPublicClient } from "@/lib/supabase/public";
import { getPublicTournament } from "@/lib/tournaments/public";

// GET /api/n8n/tournaments/{slug}/schedule?team=<name>&lang=fr|en — published matches (read-only).
export async function GET(request: Request, ctx: RouteContext<"/api/n8n/tournaments/[slug]/schedule">) {
  const denied = authorize(request);
  if (denied) return denied;

  const { slug } = await ctx.params;
  if (!slugSchema.safeParse(slug).success) return json({ error: "invalid_slug" }, 400);
  const { searchParams } = new URL(request.url);
  const team = parseTeam(searchParams);
  if (!team.ok) return json({ error: "invalid_team" }, 400);

  const tournament = await getPublicTournament(slug, createPublicClient());
  if (!tournament) return json({ error: "not_found" }, 404);
  return json(serializeSchedule(tournament, { team: team.team, locale: parseLocale(searchParams) }));
}
