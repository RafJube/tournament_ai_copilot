import { authorize, json, parseLocale, slugSchema } from "@/lib/n8n/guard";
import { serializeTeams } from "@/lib/n8n/serialize";
import { createPublicClient } from "@/lib/supabase/public";
import { getPublicTournament } from "@/lib/tournaments/public";

// GET /api/n8n/tournaments/{slug}/teams?lang=fr|en — accepted teams by pool (names only, read-only).
export async function GET(request: Request, ctx: RouteContext<"/api/n8n/tournaments/[slug]/teams">) {
  const denied = authorize(request);
  if (denied) return denied;

  const { slug } = await ctx.params;
  if (!slugSchema.safeParse(slug).success) return json({ error: "invalid_slug" }, 400);

  const tournament = await getPublicTournament(slug, createPublicClient());
  if (!tournament) return json({ error: "not_found" }, 404);
  return json(serializeTeams(tournament, parseLocale(new URL(request.url).searchParams)));
}
