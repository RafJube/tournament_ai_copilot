-- 0031_max_tournaments_setting.sql — the maximum number of tournaments an account can create becomes a platform setting (Admin > Config).
-- It was a constant (5) inside tournaments_guard() (migration 0005), counted over ALL the tournaments of the account (any status).
-- The platform admin and direct DB access stay exempt.
alter table public.platform_settings
  add column max_tournaments_per_account integer not null default 5 check (max_tournaments_per_account between 1 and 100);
grant update (max_tournaments_per_account) on public.platform_settings to authenticated;

create or replace function public.tournaments_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_max integer;
  v_count integer;
begin
  if auth.uid() is not null and not public.is_platform_admin() then
    if new.created_by is distinct from auth.uid() or new.status <> 'draft' or new.is_public then
      raise exception 'forbidden_change' using errcode = '42501';
    end if;
    select coalesce((select s.max_tournaments_per_account from public.platform_settings s where s.id), 5) into v_max;
    -- serialize concurrent creations of the same account so the quota cannot be raced
    perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 0));
    select count(*) into v_count from public.tournaments t where t.created_by = auth.uid();
    if v_count >= v_max then
      raise exception 'tournament_quota_reached' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
