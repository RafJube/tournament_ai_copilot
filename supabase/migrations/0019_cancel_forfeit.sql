-- 0019_cancel_forfeit.sql — a forfeit can be CANCELLED: the team plays again and the matches it lost by forfeit become
-- "to play" again. cancel_forfeit() does it in ONE transaction; the application computes where the matches go
-- (it lays out the matches still to play again, see src/lib/organizer/regenerate.ts) and passes the items.
--   * teams_guard / matches_guard_started (functions of 0014 and 0017): the only change is that a forfeit can be undone,
--     and only from inside cancel_forfeit() (it sets the transaction flag app.cancel_forfeit); everything else is as before.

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
         or new.forfeited_at is not null or new.manager_id is distinct from auth.uid() then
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
         or new.forfeited_at is distinct from old.forfeited_at
         or (new.status <> old.status and new.status <> 'withdrawn') then
        raise exception 'forbidden_change' using errcode = '42501';
      end if;
    end if;
  end if;

  if tg_op = 'UPDATE' and auth.uid() is not null then
    -- started tournament: no review decision any more (the platform admin included)
    if v_status in ('running', 'done') and new.status is distinct from old.status then
      raise exception 'tournament_started' using errcode = '23514';
    end if;
    -- a forfeit exists only in a running tournament; it is undone only through cancel_forfeit()
    if new.forfeited_at is distinct from old.forfeited_at
       and (v_status <> 'running'
            or (new.forfeited_at is null and coalesce(current_setting('app.cancel_forfeit', true), '') <> 'on')) then
      raise exception 'forfeit_not_allowed' using errcode = '23514';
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

create or replace function public.matches_guard_started()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is null then
    return new; -- maintenance
  end if;
  -- cancel_forfeit() gives a forfeited match back (to be played again): the only way to change a forfeited match
  if old.forfeit_team_id is not null and new.forfeit_team_id is null
     and coalesce(current_setting('app.cancel_forfeit', true), '') = 'on'
     and new.status = 'scheduled' and new.score_a is null and new.score_b is null and new.set_scores is null then
    return new;
  end if;
  if old.status in ('in_progress', 'done') then
    if new.team_a is distinct from old.team_a
       or new.team_b is distinct from old.team_b
       or new.pool_id is distinct from old.pool_id
       or new.field_id is distinct from old.field_id
       or new.starts_at is distinct from old.starts_at
       or (new.ends_at is distinct from old.ends_at and not (
             old.status = 'in_progress'
             and (new.ends_at > old.ends_at or (old.planned_ends_at is not null and new.ends_at >= old.planned_ends_at))))
       or (new.status is distinct from old.status and not (old.status = 'in_progress' and new.status = 'done')) then
      raise exception 'match_started' using errcode = '23514';
    end if;
  end if;
  -- the result of a forfeited match is settled
  if old.forfeit_team_id is not null
     and (new.score_a is distinct from old.score_a or new.score_b is distinct from old.score_b
          or new.forfeit_team_id is distinct from old.forfeit_team_id or new.status is distinct from old.status) then
    raise exception 'match_forfeited' using errcode = '23514';
  end if;
  return new;
end;
$$;

create function public.cancel_forfeit(p_team_id uuid, p_items jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_team public.teams%rowtype;
  v_status text;
  v_count integer;
  v_restored integer;
  v_updated integer;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 2000 then
    raise exception 'invalid_schedule' using errcode = '22023';
  end if;
  select * into v_team from public.teams where id = p_team_id for update;
  if v_team.id is null then
    raise exception 'invalid_forfeit' using errcode = '22023';
  end if;
  if not public.is_tournament_organizer(v_team.tournament_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select status into v_status from public.tournaments where id = v_team.tournament_id;
  if v_status <> 'running' then
    raise exception 'tournament_not_running' using errcode = '23514';
  end if;
  if v_team.forfeited_at is null then
    raise exception 'invalid_forfeit' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_items);

  perform set_config('app.cancel_forfeit', 'on', true);
  update public.teams set forfeited_at = null where id = p_team_id;

  -- the matches lost by forfeit are to be played again; parked (no field) until the items place them
  update public.matches
     set status = 'scheduled', score_a = null, score_b = null, set_scores = null, forfeit_team_id = null, field_id = null
   where tournament_id = v_team.tournament_id and forfeit_team_id = p_team_id;
  get diagnostics v_restored = row_count;
  perform set_config('app.cancel_forfeit', 'off', true);

  -- park the other matches that move, then place everything (same as apply_schedule)
  update public.matches m set field_id = null
   where m.tournament_id = v_team.tournament_id and m.status = 'scheduled'
     and m.id in (select (i ->> 'match_id')::uuid from jsonb_array_elements(p_items) as i);
  update public.matches m
     set field_id = i.field_id, starts_at = i.starts_at, ends_at = i.ends_at
    from jsonb_to_recordset(p_items) as i(match_id uuid, field_id uuid, starts_at timestamptz, ends_at timestamptz)
   where m.id = i.match_id and m.tournament_id = v_team.tournament_id and m.status = 'scheduled';
  get diagnostics v_updated = row_count;
  if v_updated <> v_count then
    raise exception 'invalid_schedule' using errcode = '22023';
  end if;
  -- every restored match must have been placed
  if exists (select 1 from public.matches m where m.tournament_id = v_team.tournament_id and m.status = 'scheduled' and m.field_id is null
             and (m.team_a = p_team_id or m.team_b = p_team_id)
             and m.id not in (select (i ->> 'match_id')::uuid from jsonb_array_elements(p_items) as i)) then
    raise exception 'invalid_schedule' using errcode = '22023';
  end if;

  -- a team cannot play two matches at once
  if exists (
    select 1
      from public.matches m
      join public.matches o
        on o.tournament_id = m.tournament_id
       and o.id <> m.id
       and o.status <> 'cancelled' and o.forfeit_team_id is null
       and (o.team_a in (m.team_a, m.team_b) or o.team_b in (m.team_a, m.team_b))
       and tstzrange(o.starts_at, o.ends_at) && tstzrange(m.starts_at, m.ends_at)
     where m.tournament_id = v_team.tournament_id
       and m.id in (select (i ->> 'match_id')::uuid from jsonb_array_elements(p_items) as i)
  ) then
    raise exception 'team_overlap' using errcode = '23514';
  end if;
  return v_restored;
end;
$$;

revoke all on function public.cancel_forfeit(uuid, jsonb) from public;
grant execute on function public.cancel_forfeit(uuid, jsonb) to authenticated;
