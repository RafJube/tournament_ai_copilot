-- 0021_replace_schedule.sql — generating (or regenerating) the whole schedule in ONE transaction.
-- Before, the application deleted the matches then inserted the new ones in two calls: an interruption in between left
-- a tournament without planning. replace_schedule() deletes and inserts together, all or nothing. It runs with the
-- caller's rights (security invoker): RLS and the field exclusion constraint still apply.
-- Refused when a match is in progress or finished (same rule as the Planning screen).

create function public.replace_schedule(p_tournament_id uuid, p_items jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count integer;
  v_inserted integer;
begin
  if not public.is_tournament_organizer(p_tournament_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 2000 then
    raise exception 'invalid_schedule' using errcode = '22023';
  end if;
  if exists (select 1 from public.matches m where m.tournament_id = p_tournament_id and m.status in ('in_progress', 'done')) then
    raise exception 'matches_started' using errcode = '23514';
  end if;
  v_count := jsonb_array_length(p_items);

  delete from public.matches where tournament_id = p_tournament_id;

  insert into public.matches (tournament_id, pool_id, field_id, team_a, team_b, starts_at, ends_at)
  select p_tournament_id, i.pool_id, i.field_id, i.team_a, i.team_b, i.starts_at, i.ends_at
    from jsonb_to_recordset(p_items) as i(pool_id uuid, field_id uuid, team_a uuid, team_b uuid, starts_at timestamptz, ends_at timestamptz);
  get diagnostics v_inserted = row_count;
  if v_inserted <> v_count then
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
  ) then
    raise exception 'team_overlap' using errcode = '23514';
  end if;
  return v_inserted;
end;
$$;

revoke all on function public.replace_schedule(uuid, jsonb) from public;
grant execute on function public.replace_schedule(uuid, jsonb) to authenticated;
