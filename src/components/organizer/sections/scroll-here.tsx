"use client";

import { useEffect } from "react";

// After an action of a lower section (pools, AI format) the page is rebuilt from the top: bring the user back to it.
// The caller gives it a key built from the URL messages, so a new result remounts it and scrolls again.
export function ScrollHere({ enabled, id }: { enabled: boolean; id: string }) {
  useEffect(() => {
    if (enabled) document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, [enabled, id]);
  return null;
}
