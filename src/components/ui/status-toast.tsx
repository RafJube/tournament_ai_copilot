"use client";

// Message of the last action, fixed at the bottom of the screen: long lists are dragged far from their top, a message
// placed there would be out of sight. Success = green pill; error = red; in progress = neutral.
export type ToastMessage = { kind: "ok" | "error"; text: string; done?: boolean } | null;

export function StatusToast({ message, success, pendingText }: { message: ToastMessage; success: boolean; pendingText: string | null }) {
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
      {success ? (
        <span className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-green-600/60 bg-green-600 px-4 py-2 text-sm font-semibold text-white shadow-lg">
          <span aria-hidden>✓</span>
          {message?.text}
        </span>
      ) : message?.kind === "error" ? (
        <span className="pointer-events-auto max-w-lg rounded-xl border border-destructive/60 bg-destructive px-4 py-2 text-sm font-medium text-white shadow-lg">{message.text}</span>
      ) : message || pendingText ? (
        <span className="pointer-events-auto rounded-full border bg-card px-4 py-2 text-sm text-muted-foreground shadow-lg">{message?.text ?? pendingText}</span>
      ) : null}
    </div>
  );
}
