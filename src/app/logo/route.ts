import { createClient } from "@supabase/supabase-js";
import { getSupabaseEnv } from "@/lib/supabase/env";

// The logo uploaded in Admin > Config (the default one is the static /logo.svg). The URL carries the version, so it can be cached forever.
// An uploaded SVG is only ever shown through <img> (no script runs there); opened directly, the sandbox policy forbids scripts too.
export async function GET() {
  try {
    const { url, anonKey } = getSupabaseEnv();
    const { data } = await createClient(url, anonKey, { auth: { persistSession: false } }).from("platform_settings").select("logo_data").maybeSingle();
    const match = typeof data?.logo_data === "string" ? /^data:(image\/(?:png|jpeg|webp|svg\+xml));base64,([A-Za-z0-9+/=]+)$/.exec(data.logo_data) : null;
    if (match) {
      return new Response(Buffer.from(match[2], "base64"), {
        headers: {
          "Content-Type": match[1],
          "Cache-Control": "public, max-age=31536000, immutable",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
        },
      });
    }
  } catch {
    // falls through: no uploaded logo
  }
  return new Response(null, { status: 404 });
}
