import { z } from "zod";

export const registrationSchema = z.object({
  name: z.string().trim().min(1).max(80),
  contactEmail: z.string().trim().email().max(254),
});

export const TEAM_STATUSES = ["pending", "accepted", "rejected", "waitlisted", "withdrawn"] as const;
export type TeamStatus = (typeof TEAM_STATUSES)[number];

// Statuses an organizer may set from the review screen ('withdrawn' is a team's own forfeit).
// A forfeit: the team loses its remaining matches (confirmation required: it cannot be undone).
export const forfeitSchema = z.object({ teamId: z.guid(), tournamentId: z.guid(), confirm: z.literal("on") });

export const reviewSchema = z.object({
  teamId: z.guid(),
  tournamentId: z.guid(),
  status: z.enum(["pending", "accepted", "rejected", "waitlisted"]),
});

// Maps a PostgreSQL / trigger error from the teams table to a UI message key.
export type TeamErrorKey = "nameTaken" | "closed" | "full" | "started" | "notRunning" | "forfeitInvalid" | "needMigration" | "noField" | "noRoom" | "conflict" | "generic";
export function teamErrorKey(error: { code?: string; message?: string }): TeamErrorKey {
  if (error.code === "23505") return "nameTaken";
  if (error.message?.includes("registration_closed")) return "closed";
  if (error.message?.includes("tournament_full")) return "full";
  // PGRST202 / 42883: the database function does not exist yet (migration 0014 not applied)
  if (error.code === "PGRST202" || error.code === "42883") return "needMigration";
  if (error.message?.includes("tournament_started")) return "started";
  if (error.message?.includes("tournament_not_running")) return "notRunning";
  if (error.message?.includes("invalid_forfeit") || error.message?.includes("forfeit_not_allowed")) return "forfeitInvalid";
  return "generic";
}
