"use client";

import { useState } from "react";
import { Label } from "@/components/ui/label";

// A colour picker and the hex code together (kept in sync), with a preview of a navy band and a button. Submitted as `brandColor`.
export function BrandColorField({ initial, defaultColor, labels }: { initial: string; defaultColor: string; labels: { label: string; help: string; reset: string } }) {
  const [color, setColor] = useState(initial);
  const valid = /^#[0-9A-Fa-f]{6}$/.test(color);
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="brandColor">{labels.label}</Label>
      <div className="flex flex-wrap items-center gap-3">
        <input type="color" aria-label={labels.label} value={valid ? color : defaultColor} onChange={(e) => setColor(e.target.value.toUpperCase())} className="h-11 w-14 cursor-pointer rounded-lg border bg-background p-1" />
        <input id="brandColor" name="brandColor" value={color} onChange={(e) => setColor(e.target.value)} maxLength={7} pattern="#[0-9A-Fa-f]{6}" required autoComplete="off" className="h-11 w-32 rounded-lg border bg-background px-3 font-mono text-base uppercase" />
        <button type="button" onClick={() => setColor(defaultColor)} className="text-sm underline-offset-4 hover:underline">{labels.reset} ({defaultColor})</button>
        <span aria-hidden className="h-11 w-24 rounded-lg border" style={{ backgroundColor: valid ? color : defaultColor }} />
      </div>
      <p className="text-xs text-muted-foreground">{labels.help}</p>
    </div>
  );
}
