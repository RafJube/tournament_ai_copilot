-- 0025_whole_plan.sql — the WHOLE planning is generated at once, every round included.
-- A match of a later round does not know its teams yet: team_a / team_b are NULL and source_a / source_b say where each
-- team will come from ({"k":"rank","tour":1,"pool":0,"rank":2} = the 2nd of pool 0 of round 1;
-- {"k":"winner","tour":2,"bracket":1,"round":0,"slot":1} = the winner of that match). The application fills the teams in
-- (resolve_references) when the pools or matches a source points to are finished.
--   * replace_plan(): replaces every match and every pool of the later rounds in ONE transaction (all or nothing);
--   * apply_format(): the same, together with the pools and the teams of round 1 (extends migration 0022);
--   * resolve_references(): fills in the teams of the matches that have not started yet.
--   * generate_round() of migration 0024 is dropped: later rounds are no longer created one by one.
-- They run with the caller's rights (security invoker): RLS and the field exclusion constraint still apply.

alter table public.matches alter column team_a drop not null;
alter table public.matches alter column team_b drop not null;
alter table public.matches add column source_a jsonb;
alter table public.matches add column source_b jsonb;
-- a match without a team must say where the team comes from
alter table public.matches add constraint matches_team_or_source check (
  (team_a is not null or source_a is not null) and (team_b is not null or source_b is not null)
);

drop function public.generate_round(uuid, integer, jsonb, jsonb, jsonb);

-- ---------------------------------------------------------------------------
-- replace_plan(tournament, matches, later_pools)
--   p_later_pools = [{"tour": 2, "name": "Poule A · T2"}, ...]
--   p_matches     = [{"tour", "stage", "pool_id" (round 1) | "later_pool" (index in p_later_pools), "bracket", "round_no", "slot",
--                     "field_id", "team_a", "team_b", "source_a", "source_b", "starts_at", "ends_at"}, ...]
-- ---------------------------------------------------------------------------
create function public.replace_plan(p_tournament_id uuid, p_matches jsonb, p_later_pools jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_pool jsonb;
  v_pool_id uuid;
  v_pool_ids uuid[] := '{}';
  v_count integer;
  v_inserted integer;
begin
  if not public.is_tournament_organizer(p_tournament_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if jsonb_typeof(p_matches) <> 'array' or jsonb_array_length(p_matches) > 2000
     or jsonb_typeof(p_later_pools) <> 'array' or jsonb_array_length(p_later_pools) > 100 then
    raise exception 'invalid_plan' using errcode = '22023';
  end if;
  if exists (select 1 from public.matches m where m.tournament_id = p_tournament_id and m.status in ('in_progress', 'done')) then
    raise exception 'matches_started' using errcode = '23514';
  end if;

  delete from public.matches where tournament_id = p_tournament_id;
  delete from public.pools where tournament_id = p_tournament_id and tour > 1;

  for v_pool in select value from jsonb_array_elements(p_later_pools) loop
    insert into public.pools (tournament_id, name, position, tour)
    values (p_tournament_id, v_pool ->> 'name', coalesce((select max(position) from public.pools where tournament_id = p_tournament_id), 0) + 1, (v_pool ->> 'tour')::integer)
    returning id into v_pool_id;
    v_pool_ids := v_pool_ids || v_pool_id;
  end loop;

  v_count := jsonb_array_length(p_matches);
  insert into public.matches (tournament_id, tour, stage, pool_id, bracket, round_no, slot, field_id, team_a, team_b, source_a, source_b, starts_at, ends_at)
  select p_tournament_id, coalesce(i.tour, 1), coalesce(i.stage, 'pool'),
         case when coalesce(i.stage, 'pool') = 'pool' then coalesce(i.pool_id, v_pool_ids[i.later_pool + 1]) end,
         i.bracket, i.round_no, i.slot, i.field_id, i.team_a, i.team_b, i.source_a, i.source_b, i.starts_at, i.ends_at
    from jsonb_to_recordset(p_matches) as i(tour integer, stage text, pool_id uuid, later_pool integer, bracket integer, round_no integer, slot integer,
                                           field_id uuid, team_a uuid, team_b uuid, source_a jsonb, source_b jsonb, starts_at timestamptz, ends_at timestamptz);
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

-- ---------------------------------------------------------------------------
-- apply_format(tournament, pools, matches, later_pools): migration 0022 + the later rounds
--   p_pools = [{"name", "team_ids": [...]}] (round 1)   p_later_pools = [{"tour", "name"}]
--   p_matches: round 1 matches use "pool_index" (index in p_pools); later rounds use "later_pool" and the fields of replace_plan
-- ---------------------------------------------------------------------------
drop function public.apply_format(uuid, jsonb, jsonb);

create function public.apply_format(p_tournament_id uuid, p_pools jsonb, p_matches jsonb, p_later_pools jsonb default '[]'::jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_pool jsonb;
  v_pool_id uuid;
  v_pool_ids uuid[] := '{}';
  v_later_ids uuid[] := '{}';
  v_updated integer;
  v_inserted integer;
  v_count integer;
begin
  if not public.is_tournament_organizer(p_tournament_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if jsonb_typeof(p_pools) <> 'array' or jsonb_array_length(p_pools) < 1 or jsonb_array_length(p_pools) > 50
     or jsonb_typeof(p_matches) <> 'array' or jsonb_array_length(p_matches) > 2000
     or jsonb_typeof(p_later_pools) <> 'array' or jsonb_array_length(p_later_pools) > 100 then
    raise exception 'invalid_plan' using errcode = '22023';
  end if;
  if exists (select 1 from public.matches m where m.tournament_id = p_tournament_id and m.status in ('in_progress', 'done')) then
    raise exception 'matches_started' using errcode = '23514';
  end if;

  delete from public.matches where tournament_id = p_tournament_id;
  delete from public.pools where tournament_id = p_tournament_id;

  for v_pool in select value from jsonb_array_elements(p_pools) loop
    insert into public.pools (tournament_id, name, position, tour)
    values (p_tournament_id, v_pool ->> 'name', coalesce(array_length(v_pool_ids, 1), 0) + 1, 1)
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

  for v_pool in select value from jsonb_array_elements(p_later_pools) loop
    insert into public.pools (tournament_id, name, position, tour)
    values (p_tournament_id, v_pool ->> 'name', array_length(v_pool_ids, 1) + coalesce(array_length(v_later_ids, 1), 0) + 1, (v_pool ->> 'tour')::integer)
    returning id into v_pool_id;
    v_later_ids := v_later_ids || v_pool_id;
  end loop;

  v_count := jsonb_array_length(p_matches);
  insert into public.matches (tournament_id, tour, stage, pool_id, bracket, round_no, slot, field_id, team_a, team_b, source_a, source_b, starts_at, ends_at)
  select p_tournament_id, coalesce(i.tour, 1), coalesce(i.stage, 'pool'),
         case when coalesce(i.stage, 'pool') = 'pool' then coalesce(v_pool_ids[i.pool_index + 1], v_later_ids[i.later_pool + 1]) end,
         i.bracket, i.round_no, i.slot, i.field_id, i.team_a, i.team_b, i.source_a, i.source_b, i.starts_at, i.ends_at
    from jsonb_to_recordset(p_matches) as i(tour integer, stage text, pool_index integer, later_pool integer, bracket integer, round_no integer, slot integer,
                                           field_id uuid, team_a uuid, team_b uuid, source_a jsonb, source_b jsonb, starts_at timestamptz, ends_at timestamptz);
  get diagnostics v_inserted = row_count;
  if v_inserted <> v_count then
    raise exception 'invalid_plan' using errcode = '22023';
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
     where m.tournament_id = p_tournament_id
  ) then
    raise exception 'team_overlap' using errcode = '23514';
  end if;
  return v_inserted;
end;
$$;

-- ---------------------------------------------------------------------------
-- resolve_references(tournament, [{"match_id", "team_a", "team_b"}, ...])
-- Fills in (or takes back, when a correction changed the standings) the teams of matches that have NOT started yet.
-- ---------------------------------------------------------------------------
create function public.resolve_references(p_tournament_id uuid, p_updates jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_updated integer;
begin
  if not public.is_tournament_organizer(p_tournament_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if jsonb_typeof(p_updates) <> 'array' or jsonb_array_length(p_updates) > 2000 then
    raise exception 'invalid_update' using errcode = '22023';
  end if;

  update public.matches m
     set team_a = i.team_a, team_b = i.team_b
    from jsonb_to_recordset(p_updates) as i(match_id uuid, team_a uuid, team_b uuid)
   where m.id = i.match_id and m.tournament_id = p_tournament_id and m.status = 'scheduled'
     and (m.source_a is not null or m.source_b is not null);
  get diagnostics v_updated = row_count;

  if exists (
    select 1
      from public.matches m
      join public.matches o
        on o.tournament_id = m.tournament_id
       and o.id <> m.id
       and o.status <> 'cancelled' and o.forfeit_team_id is null
       and (o.team_a in (m.team_a, m.team_b) or o.team_b in (m.team_a, m.team_b))
       and tstzrange(o.starts_at, o.ends_at) && tstzrange(m.starts_at, m.ends_at)
     where m.tournament_id = p_tournament_id and (m.source_a is not null or m.source_b is not null)
  ) then
    raise exception 'team_overlap' using errcode = '23514';
  end if;
  return v_updated;
end;
$$;

revoke all on function public.replace_plan(uuid, jsonb, jsonb) from public;
revoke all on function public.apply_format(uuid, jsonb, jsonb, jsonb) from public;
revoke all on function public.resolve_references(uuid, jsonb) from public;
grant execute on function public.replace_plan(uuid, jsonb, jsonb) to authenticated;
grant execute on function public.apply_format(uuid, jsonb, jsonb, jsonb) to authenticated;
grant execute on function public.resolve_references(uuid, jsonb) to authenticated;
