-- 0030_ai_daily_limit.sql — the daily limit of AI format requests per account becomes a platform setting (Admin > Config).
-- It was a constant (5) inside format_requests_guard() (migration 0008). The platform admin and direct DB access stay exempt.
alter table public.platform_settings
  add column ai_daily_limit integer not null default 5 check (ai_daily_limit between 1 and 100);
grant update (ai_daily_limit) on public.platform_settings to authenticated;

-- the number of proposals is configurable up to 5 (migration 0029): a choice can be any of them (index 0 to 4)
alter table public.format_proposal_requests drop constraint format_proposal_requests_chosen_index_check;
alter table public.format_proposal_requests add constraint format_proposal_requests_chosen_index_check
  check (chosen_index is null or chosen_index between 0 and 4);

create or replace function public.format_requests_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_max_per_day integer;
  v_count integer;
begin
  if auth.uid() is not null and not public.is_platform_admin() then
    if new.requested_by is distinct from auth.uid() or new.status <> 'pending' or new.result is not null or new.chosen_index is not null then
      raise exception 'forbidden_change' using errcode = '42501';
    end if;
    select coalesce((select s.ai_daily_limit from public.platform_settings s where s.id), 5) into v_max_per_day;
    perform pg_advisory_xact_lock(hashtextextended('format:' || auth.uid()::text, 0));
    select count(*) into v_count from public.format_proposal_requests r
    where r.requested_by = auth.uid() and r.created_at > now() - interval '24 hours';
    if v_count >= v_max_per_day then
      raise exception 'ai_quota_reached' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
