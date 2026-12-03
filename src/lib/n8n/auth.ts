import { createHash, timingSafeEqual } from "node:crypto";

export const MIN_SECRET_LENGTH = 32;

// Extracts the token from "Authorization: Bearer <token>" (null when absent or malformed).
export function parseBearer(header: string | null | undefined): string | null {
  const match = /^Bearer ([^\s]+)$/.exec(header ?? "");
  return match ? match[1] : null;
}

// Constant-time comparison (hashing first gives both sides the same length).
export function secretsMatch(provided: string, expected: string): boolean {
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export type AuthResult = "ok" | "unauthorized" | "not_configured";

// Fails closed: a missing or too short secret disables the API instead of leaving it open.
export function checkApiKey(header: string | null | undefined, secret: string | undefined): AuthResult {
  if (!secret || secret.length < MIN_SECRET_LENGTH) return "not_configured";
  const token = parseBearer(header);
  if (!token) return "unauthorized";
  return secretsMatch(token, secret) ? "ok" : "unauthorized";
}
