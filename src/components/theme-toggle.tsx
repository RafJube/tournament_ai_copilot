"use client";

import { Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";

const STORAGE_KEY = "theme";
const EVENT = "theme-change";

function subscribe(callback: () => void) {
  window.addEventListener(EVENT, callback);
  return () => window.removeEventListener(EVENT, callback);
}
const getSnapshot = () => document.documentElement.classList.contains("dark");
const getServerSnapshot = () => false;

type Props = { toDarkLabel: string; toLightLabel: string };

// Light/dark switch. The initial theme (saved choice, else the system preference) is applied by an
// inline script in <head> before first paint (see layout.tsx), so there is no flash.
export function ThemeToggle({ toDarkLabel, toLightLabel }: Props) {
  const isDark = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  function toggle() {
    const next = !isDark;
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem(STORAGE_KEY, next ? "dark" : "light");
    } catch {
      // storage can be blocked (private mode): the switch still works for this page view
    }
    window.dispatchEvent(new Event(EVENT));
  }

  const label = isDark ? toLightLabel : toDarkLabel;
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={label}
      title={label}
      className="inline-flex size-8 items-center justify-center rounded-md border hover:bg-muted"
    >
      {isDark ? <Sun className="size-4" aria-hidden /> : <Moon className="size-4" aria-hidden />}
    </button>
  );
}
