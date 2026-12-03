import "server-only";
import { NextResponse } from "next/server";
import { z } from "zod";
import { DEFAULT_LOCALE, isLocale, type Locale } from "@/lib/i18n";
import { checkApiKey } from "./auth";

const NO_STORE = { "Cache-Control": "no-store" };

export function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

// Returns an error response, or null when the caller is allowed.
// 401 never says whether the key was missing or wrong; 503 means the server is not configured (fail closed).
export function authorize(request: Request): NextResponse | null {
  const result = checkApiKey(request.headers.get("authorization"), process.env.N8N_API_KEY);
  if (result === "ok") return null;
  if (result === "not_configured") return json({ error: "service_unavailable" }, 503);
  return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: { ...NO_STORE, "WWW-Authenticate": "Bearer" } });
}

export const slugSchema = z.string().regex(/^[a-z0-9-]{1,60}$/);
const teamSchema = z.string().trim().min(1).max(80);

export function parseLocale(searchParams: URLSearchParams): Locale {
  const lang = searchParams.get("lang");
  return isLocale(lang) ? lang : DEFAULT_LOCALE;
}

export function parseTeam(searchParams: URLSearchParams): { ok: true; team: string | null } | { ok: false } {
  const raw = searchParams.get("team");
  if (raw === null) return { ok: true, team: null };
  const parsed = teamSchema.safeParse(raw);
  return parsed.success ? { ok: true, team: parsed.data } : { ok: false };
}
