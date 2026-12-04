import { z } from "zod";
import { MAX_PROPOSALS } from "@/domain/formatProposals";

// Platform settings (Admin > Config). Pure: validation and colour helpers (the database re-checks the same limits).
export const AI_PROPOSAL_MIN = 1;
export const AI_PROPOSAL_MAX = MAX_PROPOSALS;
export const AI_DAILY_MIN = 1;
export const AI_DAILY_MAX = 100;
export const MAX_TOURNAMENTS_MIN = 1;
export const MAX_TOURNAMENTS_MAX = 100;
// logoVersion 0 = the default logo (public/logo.svg); otherwise the uploaded one, served by /logo?v=<version>
export const DEFAULT_SETTINGS = { brandColor: "#0D1C2D", aiProposalCount: 3, aiDailyLimit: 5, maxTournaments: 5, logoVersion: 0 };
export type PlatformSettings = typeof DEFAULT_SETTINGS;

export const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

export const platformSettingsSchema = z.object({
  brandColor: z.string().trim().regex(HEX_COLOR),
  aiProposalCount: z.coerce.number().int().min(AI_PROPOSAL_MIN).max(AI_PROPOSAL_MAX),
  // AI format requests per account per rolling 24 h (the platform admin is exempt)
  aiDailyLimit: z.coerce.number().int().min(AI_DAILY_MIN).max(AI_DAILY_MAX),
  // tournaments an account can create (any status; the platform admin is exempt)
  maxTournaments: z.coerce.number().int().min(MAX_TOURNAMENTS_MIN).max(MAX_TOURNAMENTS_MAX),
});

// Text colour (white or near black) readable on the given background: WCAG relative luminance.
export function readableOn(hex: string): "#ffffff" | "#0b1220" {
  if (!HEX_COLOR.test(hex)) return "#ffffff";
  const channel = (i: number) => {
    const v = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
  return luminance > 0.4 ? "#0b1220" : "#ffffff";
}

// The CSS that applies the dominant colour (light theme: the dark theme keeps its own, lighter, primary).
export function brandCss(hex: string): string {
  if (!HEX_COLOR.test(hex)) return "";
  return `:root{--navy:${hex};--primary:${hex};--primary-foreground:${readableOn(hex)}}`;
}

export function normalizeSettings(row: { brand_color?: unknown; ai_proposal_count?: unknown; ai_daily_limit?: unknown; max_tournaments_per_account?: unknown; logo_version?: unknown } | null | undefined): PlatformSettings {
  const parsed = platformSettingsSchema.safeParse({ brandColor: row?.brand_color, aiProposalCount: row?.ai_proposal_count, aiDailyLimit: row?.ai_daily_limit ?? DEFAULT_SETTINGS.aiDailyLimit, maxTournaments: row?.max_tournaments_per_account ?? DEFAULT_SETTINGS.maxTournaments });
  const version = typeof row?.logo_version === "number" && Number.isInteger(row.logo_version) && row.logo_version > 0 ? row.logo_version : 0;
  return parsed.success ? { brandColor: parsed.data.brandColor.toUpperCase(), aiProposalCount: parsed.data.aiProposalCount, aiDailyLimit: parsed.data.aiDailyLimit, maxTournaments: parsed.data.maxTournaments, logoVersion: version } : DEFAULT_SETTINGS;
}

// ---- logo upload: what is accepted (checked on the SERVER, from the bytes, never from the file name or the declared type) ----
export const LOGO_MAX_BYTES = 200 * 1024;
export type LogoType = "image/png" | "image/jpeg" | "image/webp" | "image/svg+xml";

export function detectLogoType(bytes: Uint8Array): LogoType | null {
  const startsWith = (...b: number[]) => b.every((v, i) => bytes[i] === v);
  if (startsWith(0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (startsWith(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (startsWith(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
  const head = new TextDecoder().decode(bytes.slice(0, 1024)).trimStart().toLowerCase();
  if ((head.startsWith("<svg") || head.startsWith("<?xml") || head.startsWith("<!--")) && head.includes("<svg")) return "image/svg+xml";
  return null;
}
