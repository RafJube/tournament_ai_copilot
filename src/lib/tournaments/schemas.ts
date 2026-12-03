import { z } from "zod";
import { parseVenueDateTime } from "@/lib/time";

export const MAX_FIELDS_AT_CREATION = 20;
export const TOURNAMENT_STATUSES = ["draft", "open", "running", "done"] as const;

// "" (empty input) means "not provided" for optional fields coming from a form.
const emptyToUndefined = (value: unknown) => (typeof value === "string" && value.trim() === "" ? undefined : value);

// Tournament creation form. `startsAt` is a datetime-local value in venue time ("2027-06-12T09:00").
export const createTournamentSchema = z.object({
  disciplineId: z.guid(),
  name: z.string().trim().min(1).max(120),
  startsAt: z
    .string()
    .refine((value) => parseVenueDateTime(value) !== null)
    .transform((value) => parseVenueDateTime(value) as Date),
  venue: z.preprocess(emptyToUndefined, z.string().trim().max(200).optional()),
  fieldCount: z.coerce.number().int().min(1).max(MAX_FIELDS_AT_CREATION),
  capacity: z.coerce.number().int().min(2).max(1000),
  breakMinutes: z.coerce.number().int().min(0).max(240),
  formatDescription: z.preprocess(emptyToUndefined, z.string().trim().max(2000).optional()),
});
export type CreateTournamentInput = z.infer<typeof createTournamentSchema>;

// Editing a DRAFT tournament: same parameters as creation, except the number of fields (managed on the Fields
// screen, where adding or removing a field keeps the schedule consistent).
export const updateTournamentSchema = createTournamentSchema
  .omit({ fieldCount: true })
  .extend({ tournamentId: z.guid() });
export type UpdateTournamentInput = z.infer<typeof updateTournamentSchema>;

// Who may edit the parameters (sport, date, capacity...): an organizer only while the tournament is a draft;
// the platform admin at any status (same power as in the database: tournaments_guard_update exempts admins).
export function canEditTournament(status: string, isAdmin: boolean): boolean {
  return isAdmin || status === "draft";
}

// Publication screen: status + visibility. (Slug, sport and owner are immutable, see migration 0005.)
export const settingsSchema = z.object({
  tournamentId: z.guid(),
  status: z.enum(TOURNAMENT_STATUSES),
  isPublic: z.preprocess((value) => value === "on", z.boolean()),
});

// Public address of a tournament: lowercase ASCII letters, digits and dashes (DB check + n8n workflow filter: max 60).
export function slugify(name: string): string {
  const base = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/g, "");
  return base || "tournoi";
}

// Two tournaments may share a name: a short random suffix keeps the slug unique (a collision is retried).
export function makeSlug(name: string, suffix: string): string {
  return `${slugify(name)}-${suffix}`;
}

export function randomSuffix(length = 4): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

// Rules stored on the tournament: the sport's defaults (disciplines.default_rules) are merged under these
// by resolveRules(). One pool until the organizer changes it on the Pools screen.
export function buildInitialRules(breakMinutes: number) {
  return { format: "round_robin", pool_count: 1, break_minutes: breakMinutes };
}

// Maps a PostgreSQL / trigger error from editing a tournament to a UI message key.
export function updateErrorKey(error: { code?: string; message?: string }): "capacityBelowAccepted" | "sportLocked" | "generic" {
  if (error.message?.includes("capacity_below_accepted")) return "capacityBelowAccepted";
  if (error.message?.includes("forbidden_change")) return "sportLocked";
  return "generic";
}

// Maps a PostgreSQL / trigger error from creating a tournament to a UI message key.
export function tournamentErrorKey(error: { code?: string; message?: string }): "quota" | "generic" {
  if (error.message?.includes("tournament_quota_reached")) return "quota";
  return "generic";
}
