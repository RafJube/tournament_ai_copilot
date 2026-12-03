// Open-redirect protection: only same-site absolute paths are accepted as post-login targets.
export function safeNextPath(next: string | null | undefined, fallback = "/dashboard"): string {
  if (!next) return fallback;
  if (!next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return fallback;
  // reject control characters and anything that parses as another origin
  if (/[\u0000-\u001f]/.test(next)) return fallback;
  try {
    const parsed = new URL(next, "http://localhost");
    if (parsed.origin !== "http://localhost") return fallback;
  } catch {
    return fallback;
  }
  return next;
}
