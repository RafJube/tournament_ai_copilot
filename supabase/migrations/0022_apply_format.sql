-- 0022_apply_format.sql — "Apply the chosen format" in ONE transaction.
-- Before, the application chained three writes (delete the matches, rebuild the pools and assign the teams, regenerate
-- the schedule): a failure in the middle left a half-transformed tournament. apply_format() does all of it together,
-- all or nothing. The application computes the plan (who goes in which pool, which matches) and the database applies it.
-- It runs with the caller's rights (security invoker): RLS, the team guard and the field exclusion constraint still apply.
--   p_pools   = [{"name": "Poule A", "team_ids": [uuid, ...]}, ...]   (the order is the pool position; the team order is the order in the pool)
--   p_matches = [{"pool_index": 0, "field_id", "team_a", "team_b", "starts_at", "ends_at"}, ...]   (pool_index = index in p_pools)
-- Refused when a match is in progress or finished (same rule as the other screens).

create function public.apply_format(p_tournament_id uuid, p_pools jsonb, p_matches jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_pool jsonb;
  v_pool_id uuid;
  v_pool_ids uuid[] := '{}';
  v_updated integer;
  v_inserted integer;
  v_count integer;
begin
  if not public.is_tournament_organizer(p_tournament_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if jsonb_typeof(p_pools) <> 'array' or jsonb_array_length(p_pools) < 1 or jsonb_array_length(p_pools) > 50
     or jsonb_typeof(p_matches) <> 'array' or jsonb_array_length(p_matches) > 2000 then
    raise exception 'invalid_plan' using errcode = '22023';
  end if;
  if exists (select 1 from public.matches m where m.tournament_id = p_tournament_id and m.status in ('in_progress', 'done')) then
    raise exception 'matches_started' using errcode = '23514';
  end if;

  -- 1. out with the old matches, then the old pools (the teams' pool_id goes back to null by the foreign key)
  delete from public.matches where tournament_id = p_tournament_id;
  delete from public.pools where tournament_id = p_tournament_id;

  -- 2. the new pools, and the teams in them (every listed team must be an accepted team of this tournament)
  for v_pool in select value from jsonb_array_elements(p_pools) loop
    insert into public.pools (tournament_id, name, position)
    values (p_tournament_id, v_pool ->> 'name', coalesce(array_length(v_pool_ids, 1), 0) + 1)
    returning id into v_pool_id;
    v_pool_ids := v_pool_ids || v_pool_id;

    update public.teams t
       set pool_id = v_pool_id, pool_position = (x.ord - 1)::integer
      from jsonb_array_elements_text(v_pool -> 'team_ids') with ordinality as x(team_id, ord)
     where t.id = x.team_id::uuid and t.tournament_id = p_tournament_id and t.status = 'accepted';
    get diagnostics v_updated = row_count;
    if v_updated <> jsonb_array_length(v_pool -> 'team_ids') then
      raise exception 'invalid_plan' using errcode = '22023';
    end if;
  end loop;

  -- 3. the schedule
  v_count := jsonb_array_length(p_matches);
  insert into public.matches (tournament_id, pool_id, field_id, team_a, team_b, starts_at, ends_at)
  select p_tournament_id, v_pool_ids[i.pool_index + 1], i.field_id, i.team_a, i.team_b, i.starts_at, i.ends_at
    from jsonb_to_recordset(p_matches) as i(pool_index integer, field_id uuid, team_a uuid, team_b uuid, starts_at timestamptz, ends_at timestamptz);
  get diagnostics v_inserted = row_count;
  if v_inserted <> v_count then
    raise exception 'invalid_plan' using errcode = '22023';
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

revoke all on function public.apply_format(uuid, jsonb, jsonb) from public;
grant execute on function public.apply_format(uuid, jsonb, jsonb) to authenticated;
