-- 0029_platform_settings.sql — platform-wide settings, edited by the platform admin ("Admin > Config"):
--   * brand_color: the dominant colour of the interface (hex #RRGGBB), default #0D1C2D;
--   * ai_proposal_count: how many format proposals the AI is asked for (1 to 5), default 3;
--   * logo_data / logo_version: the logo shown beside the name in the header (a data URL, 200 KB at most; version 0 = the default logo).
-- ONE row (id is always true). Everyone can read it (the colour is needed before any login); only a platform admin can change it.
create table public.platform_settings (
  id boolean primary key default true check (id),
  brand_color text not null default '#0D1C2D' check (brand_color ~ '^#[0-9A-Fa-f]{6}$'),
  ai_proposal_count integer not null default 3 check (ai_proposal_count between 1 and 5),
  logo_data text check (logo_data is null or (char_length(logo_data) <= 300000 and logo_data ~ '^data:image/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$')),
  logo_version integer not null default 0,
  updated_at timestamptz not null default now()
);
insert into public.platform_settings (id) values (true);

alter table public.platform_settings enable row level security;
create policy platform_settings_select on public.platform_settings for select to anon, authenticated using (true);
create policy platform_settings_update on public.platform_settings for update to authenticated
  using (public.is_platform_admin()) with check (public.is_platform_admin());
grant select on public.platform_settings to anon, authenticated;
grant update (brand_color, ai_proposal_count, logo_data, logo_version, updated_at) on public.platform_settings to authenticated;
