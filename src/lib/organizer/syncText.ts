import type { SyncIssue } from "@/domain";

type SyncLabels = { poolsMissing: string; poolsDiffer: string; scheduleMissing: string; durationDiffers: string; breakDiffers: string };

const fill = (text: string, values: Record<string, number>) => Object.entries(values).reduce((acc, [k, v]) => acc.replace(`{${k}}`, String(v)), text);

// One readable line per difference between the format in force and what exists (pools, schedule).
export function describeSyncIssue(issue: SyncIssue, s: SyncLabels): string {
  switch (issue.kind) {
    case "pools_missing": return fill(s.poolsMissing, { expected: issue.expected });
    case "pools_differ": return fill(s.poolsDiffer, { actual: issue.actual, expected: issue.expected });
    case "schedule_missing": return s.scheduleMissing;
    case "duration_differs": return fill(s.durationDiffers, { actual: issue.actual, expected: issue.expected });
    case "break_differs": return fill(s.breakDiffers, { actual: issue.actual, expected: issue.expected });
  }
}
