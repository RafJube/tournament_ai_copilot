-- 0020_reset_delay_reference.sql — when the planning is laid out again on purpose (regeneration, drag and drop, forfeit,
-- field change), the ORIGINAL slot kept for a delay (planned_starts_at / planned_ends_at, migration 0017) is cleared on
-- the matches that move, so that they are not shown as "late" just because they were replaced. A delay entered with
-- "Shift the rest" still records the original slots (delay_running_match is unchanged).
-- Only apply_schedule (0018) and cancel_forfeit (0019) change, by the two columns set to NULL.

create or replace function public.apply_schedule(p_tournament_id uuid, p_items jsonb)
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
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 2000 then
    raise exception 'invalid_schedule' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_items);

  -- park the moved matches: a NULL field never conflicts, so matches can swap places in any order
  update public.matches m set field_id = null
   where m.tournament_id = p_tournament_id and m.status = 'scheduled'
     and m.id in (select (i ->> 'match_id')::uuid from jsonb_array_elements(p_items) as i);

  update public.matches m
     set field_id = i.field_id, starts_at = i.starts_at, ends_at = i.ends_at,
         planned_starts_at = null, planned_ends_at = null
    from jsonb_to_recordset(p_items) as i(match_id uuid, field_id uuid, starts_at timestamptz, ends_at timestamptz)
   where m.id = i.match_id and m.tournament_id = p_tournament_id and m.status = 'scheduled';
  get diagnostics v_updated = row_count;
  -- every item must be a still-scheduled match of this tournament: otherwise nothing is kept
  if v_updated <> v_count then
    raise exception 'invalid_schedule' using errcode = '22023';
  end if;

  -- a team cannot play two matches at once (the field exclusion constraint has already checked the fields)
  if exists (
    select 1
      from public.matches m
      join public.matches o
        on o.tournament_id = m.tournament_id
       and o.id <> m.id
       and o.status <> 'cancelled' and o.forfeit_team_id is null
       and (o.team_a in (m.team_a, m.team_b) or o.team_b in (m.team_a, m.team_b))
       and tstzrange(o.starts_at, o.ends_at) && tstzrange(m.starts_at, m.ends_at)
     where m.tournament_id = p_tournament_id
       and m.id in (select (i ->> 'match_id')::uuid from jsonb_array_elements(p_items) as i)
  ) then
    raise exception 'team_overlap' using errcode = '23514';
  end if;
end;
$$;

create or replace function public.cancel_forfeit(p_team_id uuid, p_items jsonb)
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
     set field_id = i.field_id, starts_at = i.starts_at, ends_at = i.ends_at,
         planned_starts_at = null, planned_ends_at = null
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
