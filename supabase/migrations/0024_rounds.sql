-- 0024_rounds.sql — a tournament in several ROUNDS (tours): pools, then pools again and/or a bracket.
--   * pools.tour and matches.tour: the round a pool / a match belongs to (1 = the first round, every existing row).
--   * a knockout match's slot is unique per tournament, round (tour), bracket, round in the bracket and slot.
--   * generate_round(): creates what a round needs in ONE transaction, all or nothing: its pools (for a pools round)
--     and its matches (pool matches or knockout matches). It replaces generate_finals_round() of migration 0023.
-- It runs with the caller's rights (security invoker): RLS and the field exclusion constraint still apply.

alter table public.pools add column tour integer not null default 1 check (tour >= 1);
alter table public.matches add column tour integer not null default 1 check (tour >= 1);

drop index public.matches_knockout_slot_uq;
create unique index matches_knockout_slot_uq on public.matches (tournament_id, tour, bracket, round_no, slot) where stage = 'knockout';

drop function public.generate_finals_round(uuid, jsonb, jsonb);

--   p_pools   = [{"name": "Poule A · T2"}, ...]                       (pools of this round; [] for a bracket)
--   p_matches = [{"stage": "pool", "pool_index": 0, ...} | {"stage": "knockout", "bracket", "round_no", "slot", ...}, ...]
--               each with field_id, team_a, team_b, starts_at, ends_at
--   p_state   = the new value of tournaments.finals_state (the seeds of the brackets), or null to leave it as it is
create function public.generate_round(p_tournament_id uuid, p_tour integer, p_state jsonb, p_pools jsonb, p_matches jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_pool jsonb;
  v_pool_id uuid;
  v_pool_ids uuid[] := '{}';
  v_inserted integer;
  v_count integer;
begin
  if not public.is_tournament_organizer(p_tournament_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_tour is null or p_tour < 2
     or jsonb_typeof(p_pools) <> 'array' or jsonb_array_length(p_pools) > 50
     or jsonb_typeof(p_matches) <> 'array' or jsonb_array_length(p_matches) < 1 or jsonb_array_length(p_matches) > 400 then
    raise exception 'invalid_round' using errcode = '22023';
  end if;
  -- the previous rounds must be over: nothing left to play or in progress
  if exists (select 1 from public.matches m where m.tournament_id = p_tournament_id and m.tour < p_tour and m.status in ('scheduled', 'in_progress')) then
    raise exception 'previous_round_not_finished' using errcode = '23514';
  end if;

  for v_pool in select value from jsonb_array_elements(p_pools) loop
    insert into public.pools (tournament_id, name, position, tour)
    values (p_tournament_id, v_pool ->> 'name', coalesce((select max(position) from public.pools where tournament_id = p_tournament_id), 0) + 1, p_tour)
    returning id into v_pool_id;
    v_pool_ids := v_pool_ids || v_pool_id;
  end loop;

  v_count := jsonb_array_length(p_matches);
  insert into public.matches (tournament_id, tour, stage, pool_id, bracket, round_no, slot, field_id, team_a, team_b, starts_at, ends_at)
  select p_tournament_id, p_tour, coalesce(i.stage, 'pool'),
         case when coalesce(i.stage, 'pool') = 'pool' then v_pool_ids[i.pool_index + 1] end,
         i.bracket, i.round_no, i.slot, i.field_id, i.team_a, i.team_b, i.starts_at, i.ends_at
    from jsonb_to_recordset(p_matches) as i(stage text, pool_index integer, bracket integer, round_no integer, slot integer, field_id uuid, team_a uuid, team_b uuid, starts_at timestamptz, ends_at timestamptz);
  get diagnostics v_inserted = row_count;
  if v_inserted <> v_count then
    raise exception 'invalid_round' using errcode = '22023';
  end if;

  if p_state is not null then
    update public.tournaments set finals_state = p_state where id = p_tournament_id;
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
     where m.tournament_id = p_tournament_id and m.tour = p_tour
  ) then
    raise exception 'team_overlap' using errcode = '23514';
  end if;
  return v_inserted;
end;
$$;

revoke all on function public.generate_round(uuid, integer, jsonb, jsonb, jsonb) from public;
grant execute on function public.generate_round(uuid, integer, jsonb, jsonb, jsonb) to authenticated;
