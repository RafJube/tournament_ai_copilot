import { z } from "zod";

export const registrationSchema = z.object({
  name: z.string().trim().min(1).max(80),
  contactEmail: z.string().trim().email().max(254),
});

export const TEAM_STATUSES = ["pending", "accepted", "rejected", "waitlisted", "withdrawn"] as const;
export type TeamStatus = (typeof TEAM_STATUSES)[number];

// Statuses an organizer may set from the review screen ('withdrawn' is a team's own forfeit).
export const reviewSchema = z.object({
  teamId: z.guid(),
  tournamentId: z.guid(),
  status: z.enum(["pending", "accepted", "rejected", "waitlisted"]),
});

// Maps a PostgreSQL / trigger error from the teams table to a UI message key.
export function teamErrorKey(error: { code?: string; message?: string }): "nameTaken" | "closed" | "full" | "generic" {
  if (error.code === "23505") return "nameTaken";
  if (error.message?.includes("registration_closed")) return "closed";
  if (error.message?.includes("tournament_full")) return "full";
  return "generic";
}
