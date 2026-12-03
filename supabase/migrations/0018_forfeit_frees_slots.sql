-- 0018_forfeit_frees_slots.sql — a FORFEITED match is never played, so it must stop occupying its field and its teams.
-- The planning is then recalculated around the remaining matches (the application does it right after a forfeit).
--   1. the field exclusion constraint ignores forfeited matches (like cancelled ones);
--   2. apply_schedule, delay_running_match and cancel_delay no longer count a forfeited match when they check that a team
--      does not play twice at once (functions of 0010 and 0017, only that condition changes).

alter table public.matches drop constraint matches_no_field_overlap;
alter table public.matches add constraint matches_no_field_overlap exclude using gist (
  field_id with =,
  tstzrange(starts_at, ends_at) with &&
) where (status <> 'cancelled' and forfeit_team_id is null);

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
     set field_id = i.field_id, starts_at = i.starts_at, ends_at = i.ends_at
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

create or replace function public.delay_running_match(p_match_id uuid, p_minutes integer, p_items jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_match public.matches%rowtype;
  v_count integer;
  v_updated integer;
begin
  if p_minutes is null or p_minutes < 1 or p_minutes > 1440 then
    raise exception 'invalid_delay' using errcode = '22023';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 2000 then
    raise exception 'invalid_schedule' using errcode = '22023';
  end if;
  select * into v_match from public.matches where id = p_match_id for update;
  if v_match.id is null then
    raise exception 'invalid_delay' using errcode = '22023';
  end if;
  if not public.is_tournament_organizer(v_match.tournament_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_match.status <> 'in_progress' then
    raise exception 'match_not_running' using errcode = '23514';
  end if;
  v_count := jsonb_array_length(p_items);

  update public.matches m set field_id = null
   where m.tournament_id = v_match.tournament_id and m.status = 'scheduled'
     and m.id in (select (i ->> 'match_id')::uuid from jsonb_array_elements(p_items) as i);

  update public.matches
     set planned_starts_at = coalesce(planned_starts_at, starts_at),
         planned_ends_at = coalesce(planned_ends_at, ends_at),
         ends_at = ends_at + make_interval(mins => p_minutes)
   where id = p_match_id;

  update public.matches m
     set planned_starts_at = coalesce(m.planned_starts_at, m.starts_at),
         planned_ends_at = coalesce(m.planned_ends_at, m.ends_at),
         field_id = i.field_id, starts_at = i.starts_at, ends_at = i.ends_at
    from jsonb_to_recordset(p_items) as i(match_id uuid, field_id uuid, starts_at timestamptz, ends_at timestamptz)
   where m.id = i.match_id and m.tournament_id = v_match.tournament_id and m.status = 'scheduled';
  get diagnostics v_updated = row_count;
  if v_updated <> v_count then
    raise exception 'invalid_schedule' using errcode = '22023';
  end if;

  if exists (
    select 1
      from public.matches m
      join public.matches o
        on o.tournament_id = m.tournament_id
       and o.id <> m.id
       and o.status <> 'cancelled' and o.forfeit_team_id is null
       and (o.team_a in (m.team_a, m.team_b) or o.team_b in (m.team_a, m.team_b))
       and tstzrange(o.starts_at, o.ends_at) && tstzrange(m.starts_at, m.ends_at)
     where m.tournament_id = v_match.tournament_id
       and (m.id = p_match_id or m.id in (select (i ->> 'match_id')::uuid from jsonb_array_elements(p_items) as i))
  ) then
    raise exception 'team_overlap' using errcode = '23514';
  end if;
end;
$$;

create or replace function public.cancel_delay(p_match_id uuid, p_items jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_match public.matches%rowtype;
  v_count integer;
  v_updated integer;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 2000 then
    raise exception 'invalid_schedule' using errcode = '22023';
  end if;
  select * into v_match from public.matches where id = p_match_id for update;
  if v_match.id is null then
    raise exception 'invalid_delay' using errcode = '22023';
  end if;
  if not public.is_tournament_organizer(v_match.tournament_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_match.status <> 'in_progress' or v_match.planned_ends_at is null then
    raise exception 'match_not_delayed' using errcode = '23514';
  end if;
  v_count := jsonb_array_length(p_items);

  update public.matches m set field_id = null
   where m.tournament_id = v_match.tournament_id and m.status = 'scheduled'
     and m.id in (select (i ->> 'match_id')::uuid from jsonb_array_elements(p_items) as i);

  update public.matches
     set ends_at = planned_ends_at, planned_starts_at = null, planned_ends_at = null
   where id = p_match_id;

  update public.matches m
     set field_id = i.field_id, starts_at = i.starts_at, ends_at = i.ends_at,
         planned_starts_at = case when i.keep_planned then m.planned_starts_at else null end,
         planned_ends_at = case when i.keep_planned then m.planned_ends_at else null end
    from jsonb_to_recordset(p_items) as i(match_id uuid, field_id uuid, starts_at timestamptz, ends_at timestamptz, keep_planned boolean)
   where m.id = i.match_id and m.tournament_id = v_match.tournament_id and m.status = 'scheduled';
  get diagnostics v_updated = row_count;
  if v_updated <> v_count then
    raise exception 'invalid_schedule' using errcode = '22023';
  end if;

  if exists (
    select 1
      from public.matches m
      join public.matches o
        on o.tournament_id = m.tournament_id
       and o.id <> m.id
       and o.status <> 'cancelled' and o.forfeit_team_id is null
       and (o.team_a in (m.team_a, m.team_b) or o.team_b in (m.team_a, m.team_b))
       and tstzrange(o.starts_at, o.ends_at) && tstzrange(m.starts_at, m.ends_at)
     where m.tournament_id = v_match.tournament_id
       and (m.id = p_match_id or m.id in (select (i ->> 'match_id')::uuid from jsonb_array_elements(p_items) as i))
  ) then
    raise exception 'team_overlap' using errcode = '23514';
  end if;
end;
$$;
