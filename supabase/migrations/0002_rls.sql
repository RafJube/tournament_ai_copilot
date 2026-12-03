-- 0002_rls.sql — helper functions, guard triggers, grants and RLS policies.
-- Roles are always derived from the database via auth.uid(); never from client-supplied values.

-- ---------------------------------------------------------------------------
-- helpers (SECURITY DEFINER so they can read the role tables without RLS recursion)
-- ---------------------------------------------------------------------------
create function public.is_platform_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce(
    (select p.is_platform_admin from public.profiles p where p.id = auth.uid()),
    false
  );
$$;

create function public.is_tournament_organizer(p_tournament_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.is_platform_admin()
    or exists (
      select 1 from public.tournament_members m
      where m.tournament_id = p_tournament_id
        and m.user_id = auth.uid()
        and m.role = 'organizer'
    );
$$;

create function public.can_view_tournament(p_tournament_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.tournaments t where t.id = p_tournament_id and t.is_public)
    or public.is_platform_admin()
    or exists (
      select 1 from public.tournament_members m
      where m.tournament_id = p_tournament_id and m.user_id = auth.uid()
    );
$$;

-- ---------------------------------------------------------------------------
-- teams: guard trigger (privilege rules + deterministic capacity check)
-- auth.uid() is null for service_role / direct DB access => treated as privileged.
-- ---------------------------------------------------------------------------
create function public.teams_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_capacity integer;
  v_status text;
  v_accepted integer;
begin
  -- serialize concurrent changes on a tournament (capacity check)
  select t.capacity, t.status into v_capacity, v_status
  from public.tournaments t where t.id = new.tournament_id for update;

  if auth.uid() is not null and not public.is_tournament_organizer(new.tournament_id) then
    if tg_op = 'INSERT' then
      if new.status <> 'pending' or new.pool_id is not null or new.manager_id is distinct from auth.uid() then
        raise exception 'forbidden_change' using errcode = '42501';
      end if;
      if v_status <> 'open' then
        raise exception 'registration_closed' using errcode = '42501';
      end if;
    else
      -- a team manager may only edit name/contact, or withdraw (forfeit)
      if new.tournament_id <> old.tournament_id
         or new.manager_id is distinct from old.manager_id
         or new.pool_id is distinct from old.pool_id
         or (new.status <> old.status and new.status <> 'withdrawn') then
        raise exception 'forbidden_change' using errcode = '42501';
      end if;
    end if;
  end if;

  if new.status = 'accepted' and (tg_op = 'INSERT' or old.status <> 'accepted') and v_capacity is not null then
    select count(*) into v_accepted
    from public.teams x
    where x.tournament_id = new.tournament_id and x.status = 'accepted' and x.id <> new.id;
    if v_accepted >= v_capacity then
      raise exception 'tournament_full' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

create trigger teams_guard_trg
  before insert or update on public.teams
  for each row execute function public.teams_guard();

-- a team manager automatically gets the team_manager role in that tournament
create function public.teams_grant_manager_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.manager_id is not null then
    insert into public.tournament_members (tournament_id, user_id, role)
    values (new.tournament_id, new.manager_id, 'team_manager')
    on conflict do nothing;
  end if;
  return new;
end;
$$;

create trigger teams_grant_manager_role_trg
  after insert on public.teams
  for each row execute function public.teams_grant_manager_role();

-- ---------------------------------------------------------------------------
-- grants (explicit least privilege; RLS then narrows rows)
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;

grant select on public.disciplines, public.tournaments, public.pools, public.fields, public.matches
  to anon, authenticated;
grant select on public.profiles, public.tournament_members, public.teams to authenticated;
grant update (display_name) on public.profiles to authenticated;
grant insert, update, delete on public.disciplines, public.tournaments, public.tournament_members,
  public.pools, public.fields, public.teams, public.matches to authenticated;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.disciplines enable row level security;
alter table public.tournaments enable row level security;
alter table public.tournament_members enable row level security;
alter table public.pools enable row level security;
alter table public.fields enable row level security;
alter table public.teams enable row level security;
alter table public.matches enable row level security;

-- profiles
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_platform_admin());
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- disciplines: readable by all, managed by platform admin
create policy disciplines_select on public.disciplines for select to anon, authenticated using (true);
create policy disciplines_admin_write on public.disciplines for all to authenticated
  using (public.is_platform_admin()) with check (public.is_platform_admin());

-- tournaments: created/deleted by platform admin, configured by organizers
create policy tournaments_select on public.tournaments for select to anon, authenticated
  using (public.can_view_tournament(id));
create policy tournaments_insert on public.tournaments for insert to authenticated
  with check (public.is_platform_admin());
create policy tournaments_update on public.tournaments for update to authenticated
  using (public.is_tournament_organizer(id)) with check (public.is_tournament_organizer(id));
create policy tournaments_delete on public.tournaments for delete to authenticated
  using (public.is_platform_admin());

-- tournament_members: managed by platform admin (assigning organizers)
create policy members_select on public.tournament_members for select to authenticated
  using (user_id = auth.uid() or public.is_tournament_organizer(tournament_id));
create policy members_admin_write on public.tournament_members for all to authenticated
  using (public.is_platform_admin()) with check (public.is_platform_admin());

-- pools / fields: visible if the tournament is visible, written by organizers
create policy pools_select on public.pools for select to anon, authenticated
  using (public.can_view_tournament(tournament_id));
create policy pools_write on public.pools for all to authenticated
  using (public.is_tournament_organizer(tournament_id))
  with check (public.is_tournament_organizer(tournament_id));

create policy fields_select on public.fields for select to anon, authenticated
  using (public.can_view_tournament(tournament_id));
create policy fields_write on public.fields for all to authenticated
  using (public.is_tournament_organizer(tournament_id))
  with check (public.is_tournament_organizer(tournament_id));

-- teams: contains personal data (contact_email) => no anon access (see public_teams view)
create policy teams_select on public.teams for select to authenticated
  using (manager_id = auth.uid() or public.is_tournament_organizer(tournament_id));
create policy teams_insert on public.teams for insert to authenticated
  with check (manager_id = auth.uid() or public.is_tournament_organizer(tournament_id));
create policy teams_update on public.teams for update to authenticated
  using (manager_id = auth.uid() or public.is_tournament_organizer(tournament_id))
  with check (manager_id = auth.uid() or public.is_tournament_organizer(tournament_id));
create policy teams_delete on public.teams for delete to authenticated
  using (public.is_tournament_organizer(tournament_id));

-- matches
create policy matches_select on public.matches for select to anon, authenticated
  using (public.can_view_tournament(tournament_id));
create policy matches_write on public.matches for all to authenticated
  using (public.is_tournament_organizer(tournament_id))
  with check (public.is_tournament_organizer(tournament_id));
