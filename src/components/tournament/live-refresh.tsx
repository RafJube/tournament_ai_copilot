"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";

type Props = { tournamentId: string; liveLabel: string };

// Keeps the public page up to date: when a match of this tournament changes (Supabase Realtime, RLS applies),
// the server-rendered page is refreshed. The browser never writes anything here.
export function LiveRefresh({ tournamentId, liveLabel }: Props) {
  const router = useRouter();
  const [connected, setConnected] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const refresh = () => {
      // several changes arrive in bursts (e.g. a regenerated schedule): refresh once
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => router.refresh(), 400);
    };

    const supabase = createClient();
    const channel = supabase
      .channel(`public-matches-${tournamentId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "matches", filter: `tournament_id=eq.${tournamentId}` }, refresh)
      .subscribe((status) => setConnected(status === "SUBSCRIBED"));

    // fallback when the connection is down or the tab was asleep: refresh when the tab becomes visible again
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      if (timer.current) clearTimeout(timer.current);
      void supabase.removeChannel(channel);
    };
  }, [tournamentId, router]);

  if (!connected) return null;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
      <span className="size-2 rounded-full bg-green-500" aria-hidden />
      {liveLabel}
    </span>
  );
}
