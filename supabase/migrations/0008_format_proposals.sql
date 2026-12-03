-- 0008_format_proposals.sql — requests for AI format proposals: result storage + daily quota.
-- The AI never writes here: the application inserts a row BEFORE calling the model (so every call counts for the
-- quota, even a failed one), then stores the proposals AFTER validating them with code (see src/domain/formatProposals.ts).

create table public.format_proposal_requests (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  requested_by uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'done', 'failed')),
  -- validated result: { interpreted, accepted: [...], rejected_count, duplicates }; null until done
  result jsonb,
  chosen_index integer check (chosen_index is null or chosen_index between 0 and 2),
  created_at timestamptz not null default now(),
  constraint format_requests_result_object check (result is null or jsonb_typeof(result) = 'object'),
  constraint format_requests_result_size check (result is null or octet_length(result::text) <= 30000)
);
create index format_requests_user_time_idx on public.format_proposal_requests (requested_by, created_at desc);
create index format_requests_tournament_idx on public.format_proposal_requests (tournament_id, created_at desc);

-- Quota: 5 requests per account per rolling 24 hours (platform admin and direct DB access exempt).
-- POC value (model cost); the constant is here, not in the application.
create function public.format_requests_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_max_per_day constant integer := 5;
  v_count integer;
begin
  if auth.uid() is not null and not public.is_platform_admin() then
    if new.requested_by is distinct from auth.uid() or new.status <> 'pending' or new.result is not null or new.chosen_index is not null then
      raise exception 'forbidden_change' using errcode = '42501';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('format:' || auth.uid()::text, 0));
    select count(*) into v_count from public.format_proposal_requests r
    where r.requested_by = auth.uid() and r.created_at > now() - interval '24 hours';
    if v_count >= c_max_per_day then
      raise exception 'ai_quota_reached' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

create trigger format_requests_guard_trg
  before insert on public.format_proposal_requests
  for each row execute function public.format_requests_guard();

grant select, insert on public.format_proposal_requests to authenticated;
grant update (status, result, chosen_index) on public.format_proposal_requests to authenticated;

alter table public.format_proposal_requests enable row level security;

-- organizers (and the admin) of the tournament only; nothing for anonymous visitors
create policy format_requests_select on public.format_proposal_requests for select to authenticated
  using (public.is_tournament_organizer(tournament_id));
create policy format_requests_insert on public.format_proposal_requests for insert to authenticated
  with check (public.is_tournament_organizer(tournament_id) and requested_by = auth.uid());
create policy format_requests_update on public.format_proposal_requests for update to authenticated
  using (public.is_tournament_organizer(tournament_id)) with check (public.is_tournament_organizer(tournament_id));
