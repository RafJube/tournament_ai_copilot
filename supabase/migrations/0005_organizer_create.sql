-- 0005_organizer_create.sql — any signed-in user may create a tournament and becomes its organizer.
-- Safeguards (PRD "Création de tournoi"): the tournament starts as a PRIVATE DRAFT, a per-account quota
-- limits abuse, creators cannot reassign ownership, and bounded sizes protect the database.
-- Previously only the platform admin could create tournaments (0002).

-- ---------------------------------------------------------------------------
-- new data + size limits
-- ---------------------------------------------------------------------------
-- free-text description of the wanted format (input of the future AI "3 format proposals" step)
alter table public.tournaments add column format_description text;

alter table public.tournaments
  add constraint tournaments_format_description_len check (format_description is null or char_length(format_description) <= 2000),
  add constraint tournaments_name_len check (char_length(name) between 1 and 120),
  add constraint tournaments_venue_len check (venue is null or char_length(venue) <= 200),
  add constraint tournaments_capacity_max check (capacity is null or capacity <= 1000),
  add constraint tournaments_rules_size check (octet_length(rules::text) <= 4000);

-- ---------------------------------------------------------------------------
-- guard: what a non-admin creator may insert + quota
-- auth.uid() is null for service_role / direct DB access => treated as privileged (same convention as teams_guard).
-- ---------------------------------------------------------------------------
create function public.tournaments_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- POC limit per non-admin account, counted over ALL tournaments (any status): counting only
  -- active ones would let a creator free the quota by setting a tournament to 'done'.
  c_max_tournaments constant integer := 5;
  v_count integer;
begin
  if auth.uid() is not null and not public.is_platform_admin() then
    if new.created_by is distinct from auth.uid() or new.status <> 'draft' or new.is_public then
      raise exception 'forbidden_change' using errcode = '42501';
    end if;
    -- serialize concurrent creations of the same account so the quota cannot be raced
    perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 0));
    select count(*) into v_count from public.tournaments t where t.created_by = auth.uid();
    if v_count >= c_max_tournaments then
      raise exception 'tournament_quota_reached' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

create trigger tournaments_guard_trg
  before insert on public.tournaments
  for each row execute function public.tournaments_guard();

-- the creator becomes organizer of the new tournament (platform admins already manage everything)
create function public.tournaments_grant_organizer_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.created_by is not null
     and not exists (select 1 from public.profiles p where p.id = new.created_by and p.is_platform_admin) then
    insert into public.tournament_members (tournament_id, user_id, role)
    values (new.id, new.created_by, 'organizer')
    on conflict do nothing;
  end if;
  return new;
end;
$$;

create trigger tournaments_grant_organizer_role_trg
  after insert on public.tournaments
  for each row execute function public.tournaments_grant_organizer_role();

-- bounded number of fields per tournament (organizers can now be anyone)
create function public.fields_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.fields f where f.tournament_id = new.tournament_id) >= 50 then
    raise exception 'too_many_fields' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger fields_guard_trg
  before insert on public.fields
  for each row execute function public.fields_guard();

-- ---------------------------------------------------------------------------
-- privileges + RLS
-- ---------------------------------------------------------------------------
-- Ownership (created_by), the sport and the public address (slug) are immutable for API users:
-- otherwise an organizer could set created_by to another account and exhaust that account's quota.
revoke update on public.tournaments from authenticated;
grant update (name, starts_at, venue, capacity, rules, status, is_public, format_description)
  on public.tournaments to authenticated;

drop policy tournaments_insert on public.tournaments;
create policy tournaments_insert on public.tournaments for insert to authenticated
  with check (public.is_platform_admin() or created_by = auth.uid());
