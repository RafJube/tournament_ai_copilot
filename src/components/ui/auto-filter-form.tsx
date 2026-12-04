"use client";

import { usePathname, useRouter } from "next/navigation";
import { useRef, useTransition, type ReactNode } from "react";

// A filter form that applies itself: a change of a select / checkbox updates the URL at once, typing in a text field
// does it after a short pause. The filters stay in the URL (shareable) and the form stays mounted (focus is kept).
// Without JavaScript it is still a plain GET form: put the submit button in a <noscript>.
export function AutoFilterForm({ className, children }: { className?: string; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const apply = (form: HTMLFormElement) => {
    const params = new URLSearchParams();
    for (const [key, value] of new FormData(form).entries()) {
      if (typeof value === "string" && value !== "") params.append(key, value);
    }
    const query = params.toString();
    startTransition(() => router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false }));
  };

  return (
    <form
      method="get"
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        apply(e.currentTarget);
      }}
      onChange={(e) => {
        const form = e.currentTarget;
        const target = e.target as HTMLElement;
        if (timer.current) clearTimeout(timer.current);
        if (target instanceof HTMLInputElement && (target.type === "text" || target.type === "search" || target.type === "")) {
          timer.current = setTimeout(() => apply(form), 300);
        } else {
          apply(form);
        }
      }}
    >
      {children}
    </form>
  );
}
