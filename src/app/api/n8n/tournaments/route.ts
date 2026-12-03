import { authorize, json, parseLocale } from "@/lib/n8n/guard";
import { serializeTournamentList } from "@/lib/n8n/serialize";
import { createPublicClient } from "@/lib/supabase/public";
import { listPublicTournaments } from "@/lib/tournaments/public";

// GET /api/n8n/tournaments?lang=fr|en — public tournaments (read-only).
export async function GET(request: Request) {
  const denied = authorize(request);
  if (denied) return denied;

  const locale = parseLocale(new URL(request.url).searchParams);
  const list = await listPublicTournaments(createPublicClient());
  return json(serializeTournamentList(list, locale));
}
