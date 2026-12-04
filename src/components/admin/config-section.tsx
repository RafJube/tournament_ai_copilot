import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requireAdmin } from "@/lib/auth/guards";
import { getI18n } from "@/lib/i18n/server";
import { loadPlatformSettings } from "@/lib/platform/settings";
import { MAX_TOURNAMENTS_MAX, MAX_TOURNAMENTS_MIN, AI_DAILY_MAX, AI_DAILY_MIN, AI_PROPOSAL_MAX, AI_PROPOSAL_MIN, DEFAULT_SETTINGS } from "@/lib/platform/schema";
import { BrandColorField } from "@/components/admin/brand-color-field";
import { removeLogo, updatePlatformSettings, uploadLogo } from "@/app/admin/config/actions";

export async function ConfigSection({ query }: { query: Record<string, string | string[] | undefined> }) {
  const { t } = await getI18n();
  await requireAdmin(); // anyone who is not a platform admin gets a 404
  const c = t.admin.config;
  const settings = await loadPlatformSettings();
  const errors = c.errors as Record<string, string>;
  const error = typeof query.error === "string" ? (errors[query.error] ?? c.errors.generic) : null;

  return (
    <>
      <header className="flex flex-col gap-1">
        <h2 className="font-display text-2xl font-bold">{c.title}</h2>
        <p className="text-sm text-muted-foreground">{c.intro}</p>
      </header>
      {query.saved ? <p role="status" className="rounded-lg border p-3 text-sm">{c.saved}</p> : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}

      <form action={updatePlatformSettings} className="flex flex-col gap-6 rounded-lg border p-4">
        <BrandColorField initial={settings.brandColor} defaultColor={DEFAULT_SETTINGS.brandColor} labels={{ label: c.brandColor, help: c.brandColorHelp, reset: c.reset }} />
        <div className="flex flex-col gap-2">
          <Label htmlFor="aiProposalCount">{c.aiProposalCount}</Label>
          <Input id="aiProposalCount" name="aiProposalCount" type="number" inputMode="numeric" min={AI_PROPOSAL_MIN} max={AI_PROPOSAL_MAX} step={1} required defaultValue={settings.aiProposalCount} className="w-24" />
          <p className="text-xs text-muted-foreground">{c.aiProposalCountHelp.replace("{min}", String(AI_PROPOSAL_MIN)).replace("{max}", String(AI_PROPOSAL_MAX))}</p>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="aiDailyLimit">{c.aiDailyLimit}</Label>
          <Input id="aiDailyLimit" name="aiDailyLimit" type="number" inputMode="numeric" min={AI_DAILY_MIN} max={AI_DAILY_MAX} step={1} required defaultValue={settings.aiDailyLimit} className="w-24" />
          <p className="text-xs text-muted-foreground">{c.aiDailyLimitHelp.replace("{min}", String(AI_DAILY_MIN)).replace("{max}", String(AI_DAILY_MAX))}</p>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="maxTournaments">{c.maxTournaments}</Label>
          <Input id="maxTournaments" name="maxTournaments" type="number" inputMode="numeric" min={MAX_TOURNAMENTS_MIN} max={MAX_TOURNAMENTS_MAX} step={1} required defaultValue={settings.maxTournaments} className="w-24" />
          <p className="text-xs text-muted-foreground">{c.maxTournamentsHelp.replace("{min}", String(MAX_TOURNAMENTS_MIN)).replace("{max}", String(MAX_TOURNAMENTS_MAX))}</p>
        </div>
        <div><Button type="submit">{c.save}</Button></div>
      </form>

      <section className="flex flex-col gap-3 rounded-lg border p-4" aria-label={c.logo}>
        <h3 className="font-medium">{c.logo}</h3>
        <div className="flex items-center gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element -- a small logo, possibly an SVG */}
          <img src={settings.logoVersion > 0 ? `/logo?v=${settings.logoVersion}` : "/logo.svg"} alt="" className="size-14 rounded-lg border bg-card object-contain p-1" />
          <p className="text-sm text-muted-foreground">{settings.logoVersion > 0 ? c.logoCustom : c.logoDefault}</p>
        </div>
        <form action={uploadLogo} className="flex flex-wrap items-center gap-3">
          <input type="file" name="logo" accept="image/png,image/jpeg,image/webp,image/svg+xml" required className="text-sm" aria-label={c.logo} />
          <Button type="submit" variant="outline">{c.logoUpload}</Button>
        </form>
        <p className="text-xs text-muted-foreground">{c.logoHelp}</p>
        {settings.logoVersion > 0 ? (
          <form action={removeLogo}><Button type="submit" variant="ghost" size="sm">{c.logoRemove}</Button></form>
        ) : null}
      </section>
    </>
  );
}
