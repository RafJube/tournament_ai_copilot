-- 0016_running_match_delay.sql — a match IN PROGRESS can run late: its end can be pushed back (never earlier).
-- 1. matches_guard_started: for a match in progress, ends_at may increase; everything else stays frozen
--    (replaces the function of 0014; the rest is unchanged).
-- 2. delay_running_match(match, minutes, items): extends the running match and moves the matches it bothers, in ONE
--    transaction. The application computes the items (src/domain/reschedule.ts, absorbDelay); the database writes them
--    all or none and checks again that no team plays twice at once (the field exclusion constraint checks the fields).

create or replace function public.matches_guard_started()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is null then
    return new; -- maintenance
  end if;
  if old.status in ('in_progress', 'done') then
    if new.team_a is distinct from old.team_a
       or new.team_b is distinct from old.team_b
       or new.pool_id is distinct from old.pool_id
       or new.field_id is distinct from old.field_id
       or new.starts_at is distinct from old.starts_at
       -- the end of a match in progress may only move LATER (it runs over); a finished match keeps its times
       or (new.ends_at is distinct from old.ends_at and not (old.status = 'in_progress' and new.ends_at > old.ends_at))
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

create function public.delay_running_match(p_match_id uuid, p_minutes integer, p_items jsonb)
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

  -- park the matches that move (a NULL field never conflicts), extend the running match, then place the moved ones
  update public.matches m set field_id = null
   where m.tournament_id = v_match.tournament_id and m.status = 'scheduled'
     and m.id in (select (i ->> 'match_id')::uuid from jsonb_array_elements(p_items) as i);

  update public.matches set ends_at = ends_at + make_interval(mins => p_minutes) where id = p_match_id;

  update public.matches m
     set field_id = i.field_id, starts_at = i.starts_at, ends_at = i.ends_at
    from jsonb_to_recordset(p_items) as i(match_id uuid, field_id uuid, starts_at timestamptz, ends_at timestamptz)
   where m.id = i.match_id and m.tournament_id = v_match.tournament_id and m.status = 'scheduled';
  get diagnostics v_updated = row_count;
  if v_updated <> v_count then
    raise exception 'invalid_schedule' using errcode = '22023';
  end if;

  -- a team cannot play two matches at once
  if exists (
    select 1
      from public.matches m
      join public.matches o
        on o.tournament_id = m.tournament_id
       and o.id <> m.id
       and o.status <> 'cancelled'
       and (o.team_a in (m.team_a, m.team_b) or o.team_b in (m.team_a, m.team_b))
       and tstzrange(o.starts_at, o.ends_at) && tstzrange(m.starts_at, m.ends_at)
     where m.tournament_id = v_match.tournament_id
       and (m.id = p_match_id or m.id in (select (i ->> 'match_id')::uuid from jsonb_array_elements(p_items) as i))
  ) then
    raise exception 'team_overlap' using errcode = '23514';
  end if;
end;
$$;

revoke all on function public.delay_running_match(uuid, integer, jsonb) from public;
grant execute on function public.delay_running_match(uuid, integer, jsonb) to authenticated;
