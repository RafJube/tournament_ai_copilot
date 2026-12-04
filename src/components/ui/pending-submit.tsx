"use client";

import type { ComponentProps } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";

// Submit button of a server-action form that SHOWS WORK IN PROGRESS: while the action runs (the AI call can take up to half a minute) the button
// is disabled (no double submit) and a spinner with a message appears under it. Must be rendered inside the <form>.
export function PendingSubmit({ children, pendingLabel, pendingHint, variant, size }: {
  children: React.ReactNode;
  pendingLabel: string;
  pendingHint?: string;
  variant?: ComponentProps<typeof Button>["variant"];
  size?: ComponentProps<typeof Button>["size"];
}) {
  const { pending } = useFormStatus();
  return (
    <div className="flex flex-col gap-2">
      <div>
        <Button type="submit" variant={variant} size={size} disabled={pending} aria-busy={pending}>
          {pending ? <Spinner /> : null}
          {pending ? pendingLabel : children}
        </Button>
      </div>
      <div role="status" aria-live="polite">
        {pending ? (
          <div className="flex items-start gap-3 rounded-lg border border-court/50 bg-court/5 p-3 text-sm">
            <Spinner className="mt-0.5 size-5 text-court" />
            <div className="flex flex-1 flex-col gap-2">
              <p className="font-semibold">{pendingLabel}</p>
              {pendingHint ? <p className="text-muted-foreground">{pendingHint}</p> : null}
              <span className="relative block h-1.5 overflow-hidden rounded-full bg-court/20" aria-hidden>
                <span className="absolute inset-y-0 w-1/3 animate-[loader-slide_1.2s_ease-in-out_infinite] rounded-full bg-court" />
              </span>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Spinner({ className = "size-4" }: { className?: string }) {
  return (
    <svg className={`animate-spin ${className}`} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}
