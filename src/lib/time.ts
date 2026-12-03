import { DISPLAY_TIME_ZONE } from "@/lib/format";

// <input type="datetime-local"> values have no time zone: in this POC they mean venue time (Europe/Paris).

function zoneOffsetMinutes(date: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: DISPLAY_TIME_ZONE,
    hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(date);
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return (asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60_000;
}

// "2027-06-12T09:00" (venue time) -> exact instant. Returns null when the value is malformed.
export function parseVenueDateTime(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  if (new Date(guess).getUTCMonth() !== mo - 1) return null; // e.g. 31 February
  const first = zoneOffsetMinutes(new Date(guess));
  let result = guess - first * 60_000;
  const second = zoneOffsetMinutes(new Date(result));
  if (second !== first) result = guess - second * 60_000; // across a DST change
  return new Date(result);
}

// instant -> "YYYY-MM-DDTHH:mm" in venue time, for datetime-local inputs.
export function toVenueDateTimeInput(value: string | Date): string {
  const date = new Date(value);
  const shifted = new Date(date.getTime() + zoneOffsetMinutes(date) * 60_000);
  return shifted.toISOString().slice(0, 16);
}

// current instant (a function of its own: server pages read it once per request, outside of any render logic)
export const nowMs = (): number => Date.now();
