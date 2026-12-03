import Link from "next/link";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { withStandingsDefaults } from "@/domain/sportDefinition";
import { requireAdmin } from "@/lib/auth/guards";
import { getI18n } from "@/lib/i18n/server";
import { SPORT_ERROR_KEYS } from "@/lib/sports/schemas";
import { createClient } from "@/lib/supabase/server";
import { createSport, updateSport } from "./actions";

const areaClass =
  "w-full rounded-lg border border-input bg-transparent px-3 py-2 font-mono text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export default function AdminSportsPage({ searchParams }: PageProps<"/admin/sports">) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6">
      <Suspense fallback={null}>
        <Content searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<"/admin/sports">["searchParams"] }) {
  const { t } = await getI18n();
  await requireAdmin(); // anyone who is not a platform admin gets a 404
  const query = await searchParams;
  const s = t.admin.sports;

  const supabase = await createClient();
  const { data } = await supabase.from("disciplines").select("id, slug, name, default_rules, rule_limits").order("name");
  const sports = data ?? [];

  const errorKey = SPORT_ERROR_KEYS.find((key) => key === query.error);
  const errorSport = typeof query.sport === "string" ? query.sport : undefined;
  const errorText = errorKey ? s.errors[errorKey] : null;
  const json = (value: unknown) => JSON.stringify(value ?? {}, null, 2);

  return (
    <>
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">{s.title}</h1>
        <p className="text-sm text-muted-foreground">{s.intro}</p>
      </header>

      {query.saved ? (
        <p role="status" className="rounded-lg border p-3 text-sm">
          {s.saved}
        </p>
      ) : null}
      {errorText && !errorSport ? (
        <p role="alert" className="text-sm text-destructive">
          {errorText}
        </p>
      ) : null}

      <details className="rounded-lg border p-4">
        <summary className="cursor-pointer font-medium">{s.create}</summary>
        <form action={createSport} className="mt-4 flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="new-slug">{s.slug}</Label>
            <Input id="new-slug" name="slug" required minLength={2} maxLength={40} pattern="[a-z0-9\-]{2,40}" autoComplete="off" />
            <p className="text-xs text-muted-foreground">{s.slugHelp}</p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="new-name">{s.name}</Label>
            <Input id="new-name" name="name" required maxLength={80} autoComplete="off" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="new-defaultRules">{s.defaultRules}</Label>
            <textarea id="new-defaultRules" name="defaultRules" rows={14} required maxLength={4000} defaultValue={json(withStandingsDefaults({ match_duration_minutes: 45, standings: { win: 3, draw: 1, loss: 0, tiebreakers: [] } }))} className={areaClass} />
            <p className="text-xs text-muted-foreground">{s.defaultRulesHelp}</p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="new-ruleLimits">{s.ruleLimits}</Label>
            <textarea id="new-ruleLimits" name="ruleLimits" rows={5} maxLength={4000} defaultValue="{}" className={areaClass} />
            <p className="text-xs text-muted-foreground">{s.ruleLimitsHelp}</p>
          </div>
          <div>
            <Button type="submit">{s.submitCreate}</Button>
          </div>
        </form>
      </details>

      <ul className="flex flex-col gap-4">
        {sports.map((sport) => (
          <li key={sport.id} className="rounded-lg border p-4">
            <form action={updateSport} className="flex flex-col gap-4">
              <input type="hidden" name="id" value={sport.id} />
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="font-medium">{sport.name}</h2>
                <code className="text-xs text-muted-foreground">{sport.slug}</code>
              </div>
              {errorText && errorSport === sport.id ? (
                <p role="alert" className="text-sm text-destructive">
                  {errorText}
                </p>
              ) : null}
              <div className="flex flex-col gap-2">
                <Label htmlFor={`name-${sport.id}`}>{s.name}</Label>
                <Input id={`name-${sport.id}`} name="name" required maxLength={80} defaultValue={sport.name} autoComplete="off" />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor={`rules-${sport.id}`}>{s.defaultRules}</Label>
                <textarea id={`rules-${sport.id}`} name="defaultRules" rows={16} required maxLength={4000} defaultValue={json(withStandingsDefaults(sport.default_rules))} className={areaClass} />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor={`limits-${sport.id}`}>{s.ruleLimits}</Label>
                <textarea id={`limits-${sport.id}`} name="ruleLimits" rows={5} maxLength={4000} defaultValue={json(sport.rule_limits)} className={areaClass} />
              </div>
              <div>
                <Button type="submit">{s.save}</Button>
              </div>
            </form>
          </li>
        ))}
      </ul>

      <Link href="/dashboard" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
        {s.back}
      </Link>
    </>
  );
}
