"use client";

import { useEffect, useState } from "react";

// Message of the action that was just done (the page was re-read after a server action), fixed at the bottom of the
// screen so that it is seen wherever the page is scrolled. A success disappears after 5 seconds.
export function FlashToast({ text, kind = "ok" }: { text: string; kind?: "ok" | "error" }) {
  const [hidden, setHidden] = useState<string | null>(null); // the message that has timed out
  useEffect(() => {
    const timer = setTimeout(() => setHidden(`${kind}:${text}`), kind === "ok" ? 5000 : 9000);
    return () => clearTimeout(timer);
  }, [text, kind]);
  if (hidden === `${kind}:${text}`) return null;
  return (
    <div role={kind === "ok" ? "status" : "alert"} className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
      <span
        className={`pointer-events-auto max-w-lg rounded-xl px-4 py-2 text-sm font-semibold text-white shadow-lg ${kind === "ok" ? "rounded-full bg-green-600" : "bg-destructive"}`}
      >
        {kind === "ok" ? "✓ " : ""}
        {text}
      </span>
    </div>
  );
}
