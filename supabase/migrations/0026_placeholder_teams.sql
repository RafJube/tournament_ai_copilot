-- 0026_placeholder_teams.sql — empty teams ("Équipe 12", "Équipe 13"...) that complete a tournament which does not have all
-- its teams yet, so that the pools and the schedule can be generated for the wanted number of teams.
--   * teams.is_placeholder: such a team is a real row (matches point to it) but is not a registration: it does not count
--     toward the capacity, so the real teams can still be accepted;
--   * apply_format() takes p_new_teams ([{"id", "name"}]) and creates them with the plan, in the same transaction.
-- Applying a format again first deletes the empty teams of the previous plan.

alter table public.teams add column is_placeholder boolean not null default false;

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

  if new.status = 'accepted' and not new.is_placeholder and (tg_op = 'INSERT' or old.status <> 'accepted') and v_capacity is not null then
    select count(*) into v_accepted
    from public.teams x
    where x.tournament_id = new.tournament_id and x.status = 'accepted' and not x.is_placeholder and x.id <> new.id;
    if v_accepted >= v_capacity then
      raise exception 'tournament_full' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

drop function public.apply_format(uuid, jsonb, jsonb, jsonb);

create function public.apply_format(p_tournament_id uuid, p_pools jsonb, p_matches jsonb, p_later_pools jsonb default '[]'::jsonb, p_new_teams jsonb default '[]'::jsonb)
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

  -- empty teams completing the tournament to its wanted number of teams (they come with the plan, all or nothing)
  if jsonb_typeof(p_new_teams) <> 'array' or jsonb_array_length(p_new_teams) > 1000 then
    raise exception 'invalid_plan' using errcode = '22023';
  end if;
  delete from public.teams where tournament_id = p_tournament_id and is_placeholder;
  insert into public.teams (id, tournament_id, name, contact_email, status, is_placeholder)
  select i.id, p_tournament_id, i.name, 'vide@placeholder.invalid', 'accepted', true
    from jsonb_to_recordset(p_new_teams) as i(id uuid, name text);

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
