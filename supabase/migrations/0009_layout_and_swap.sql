-- 0009_layout_and_swap.sql — drag and drop on the Pools and Schedule screens.
-- 1. Order of the teams inside a pool (seeding order: it drives the round-robin order of the schedule).
-- 2. save_teams_layout(): moves/reorders many teams in ONE transaction (all or nothing).
-- 3. swap_matches(): exchanges the slots (field + start) of two matches in ONE transaction.
-- Both functions run with the caller's rights (security invoker): RLS and the guard triggers still apply.

-- ---------------------------------------------------------------------------
-- 1. position of a team inside its pool
-- ---------------------------------------------------------------------------
alter table public.teams add column pool_position integer check (pool_position is null or pool_position >= 0);

-- a team manager must not reorder teams either: pool_position joins pool_id in the protected columns
create or replace function public.teams_guard()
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
      if new.status <> 'pending' or new.pool_id is not null or new.pool_position is not null
         or new.manager_id is distinct from auth.uid() then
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
         or new.pool_position is distinct from old.pool_position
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

-- ---------------------------------------------------------------------------
-- 2. save_teams_layout(tournament, [{team_id, pool_id|null, position}, ...])
-- ---------------------------------------------------------------------------
create function public.save_teams_layout(p_tournament_id uuid, p_items jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count integer;
  v_updated integer;
begin
  if not public.is_tournament_organizer(p_tournament_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 1000 then
    raise exception 'invalid_layout' using errcode = '22023';
  end if;
  -- pools decide who plays whom: no change once matches exist (same rule as the Pools screen)
  if exists (select 1 from public.matches m where m.tournament_id = p_tournament_id) then
    raise exception 'matches_exist' using errcode = '23514';
  end if;

  v_count := jsonb_array_length(p_items);
  update public.teams t
     set pool_id = i.pool_id, pool_position = i.position
    from jsonb_to_recordset(p_items) as i(team_id uuid, pool_id uuid, "position" integer)
   where t.id = i.team_id and t.tournament_id = p_tournament_id and t.status = 'accepted';
  get diagnostics v_updated = row_count;
  -- every item must have matched an accepted team of this tournament: otherwise nothing is kept
  if v_updated <> v_count then
    raise exception 'invalid_layout' using errcode = '22023';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. swap_matches(a, b): the two matches exchange field and start time
-- ---------------------------------------------------------------------------
create function public.swap_matches(p_a uuid, p_b uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  a public.matches%rowtype;
  b public.matches%rowtype;
begin
  if p_a is null or p_b is null or p_a = p_b then
    raise exception 'invalid_swap' using errcode = '22023';
  end if;
  -- lock both rows in a stable order (no deadlock between two concurrent swaps)
  perform 1 from public.matches where id in (p_a, p_b) order by id for update;
  select * into a from public.matches where id = p_a;
  select * into b from public.matches where id = p_b;
  if a.id is null or b.id is null or a.tournament_id <> b.tournament_id then
    raise exception 'invalid_swap' using errcode = '22023';
  end if;
  if not public.is_tournament_organizer(a.tournament_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if a.status <> 'scheduled' or b.status <> 'scheduled' then
    raise exception 'match_not_movable' using errcode = '23514';
  end if;

  -- a NULL field never conflicts: park A first so that B can take its slot, then A takes B's old slot.
  -- Each match keeps its own duration.
  update public.matches set field_id = null where id = a.id;
  update public.matches
     set field_id = a.field_id, starts_at = a.starts_at, ends_at = a.starts_at + (b.ends_at - b.starts_at)
   where id = b.id;
  update public.matches
     set field_id = b.field_id, starts_at = b.starts_at, ends_at = b.starts_at + (a.ends_at - a.starts_at)
   where id = a.id;

  -- the field exclusion constraint has already checked the fields; a team playing twice at once is checked here
  if exists (
    select 1
      from public.matches m
      join public.matches o
        on o.tournament_id = m.tournament_id
       and o.id <> m.id
       and o.status <> 'cancelled'
       and (o.team_a in (m.team_a, m.team_b) or o.team_b in (m.team_a, m.team_b))
       and tstzrange(o.starts_at, o.ends_at) && tstzrange(m.starts_at, m.ends_at)
     where m.id in (a.id, b.id)
  ) then
    raise exception 'team_overlap' using errcode = '23514';
  end if;
end;
$$;

revoke all on function public.save_teams_layout(uuid, jsonb) from public;
revoke all on function public.swap_matches(uuid, uuid) from public;
grant execute on function public.save_teams_layout(uuid, jsonb) to authenticated;
grant execute on function public.swap_matches(uuid, uuid) to authenticated;
