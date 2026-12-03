import Link from "next/link";
import { getI18n } from "@/lib/i18n/server";

export type OrganizerSection = "teams" | "fields" | "pools" | "schedule" | "scores" | "format" | "settings";

export async function OrganizerNav({ id, current }: { id: string; current: OrganizerSection }) {
  const { t } = await getI18n();
  const items: OrganizerSection[] = ["teams", "fields", "pools", "schedule", "scores", "format", "settings"];
  return (
    <nav aria-label="Organizer" className="flex flex-wrap gap-2 text-sm">
      {items.map((key) => (
        <Link
          key={key}
          href={`/organizer/${id}/${key}`}
          aria-current={key === current ? "page" : undefined}
          className={`rounded-full border px-3 py-1 ${key === current ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
        >
          {t.planning.nav[key]}
        </Link>
      ))}
    </nav>
  );
}
