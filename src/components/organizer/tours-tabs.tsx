"use client";

import { useEffect, useState, type ReactNode } from "react";

export type TourTab = { key: string; label: string; sub: string; count: string; content: ReactNode };

// One tab per round of the tournament. Every round is rendered by the server (the cards carry server actions) and the tabs only
// show one of them, so nothing is lost when switching and a link to a match (#match-…) opens the round that holds it.
// A tournament played in one round has no tab bar.
export function ToursTabs({ tabs, defaultKey }: { tabs: TourTab[]; defaultKey: string }) {
  const [active, setActive] = useState(defaultKey);

  // coming back on a match after an action (…#match-<id>): show the round of that match, then scroll to it
  useEffect(() => {
    const id = window.location.hash.replace(/^#/, "");
    if (!id) return;
    const target = document.getElementById(id);
    const panel = target?.closest<HTMLElement>("[data-tour-panel]");
    const wanted = panel?.dataset.tourPanel;
    if (wanted && wanted !== active) {
      requestAnimationFrame(() => {
        setActive(wanted);
        requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: "center" }));
      });
    }
    // only once, when the page opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (tabs.length === 1) return <>{tabs[0].content}</>;
  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" aria-label="Rounds" className="-mx-1 flex gap-1 overflow-x-auto border-b">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={tab.key === active}
            onClick={() => setActive(tab.key)}
            className={`-mb-px flex shrink-0 flex-col items-start border-b-2 px-4 py-2 text-left transition ${
              tab.key === active ? "border-court text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            <span className="text-base font-semibold">{tab.label}</span>
            <span className="text-xs">{tab.sub} · {tab.count}</span>
          </button>
        ))}
      </div>
      {tabs.map((tab) => (
        <div key={tab.key} role="tabpanel" data-tour-panel={tab.key} hidden={tab.key !== active}>
          {tab.content}
        </div>
      ))}
    </div>
  );
}
