-- 0010_apply_schedule.sql — apply a recalculated schedule in ONE transaction (drag and drop reordering).
-- The application computes the new field and times of the moved matches (src/domain/reschedule.ts); this function
-- writes them all or none. It runs with the caller's rights (security invoker): RLS and the field exclusion
-- constraint still apply, and a team playing twice at once is checked again here.

create function public.apply_schedule(p_tournament_id uuid, p_items jsonb)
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
       and o.status <> 'cancelled'
       and (o.team_a in (m.team_a, m.team_b) or o.team_b in (m.team_a, m.team_b))
       and tstzrange(o.starts_at, o.ends_at) && tstzrange(m.starts_at, m.ends_at)
     where m.tournament_id = p_tournament_id
       and m.id in (select (i ->> 'match_id')::uuid from jsonb_array_elements(p_items) as i)
  ) then
    raise exception 'team_overlap' using errcode = '23514';
  end if;
end;
$$;

revoke all on function public.apply_schedule(uuid, jsonb) from public;
grant execute on function public.apply_schedule(uuid, jsonb) to authenticated;
