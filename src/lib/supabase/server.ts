import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { getSupabaseEnv } from "./env";

// Server-side client acting AS THE LOGGED-IN USER: Row Level Security applies.
// Never use the service_role key here.
export async function createClient() {
  // The Supabase client reads the clock (token expiry). Wait for a real request first, so this never runs
  // while Next prerenders / prefetches a page shell (Cache Components flags that as an unstable value).
  await connection();
  const cookieStore = await cookies();
  const { url, anonKey } = getSupabaseEnv();

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Called from a Server Component: cookies are read-only there.
          // The proxy refreshes the session, so this can be ignored.
        }
      },
    },
  });
}
