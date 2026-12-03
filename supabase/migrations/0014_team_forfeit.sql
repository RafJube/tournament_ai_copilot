-- 0014_team_forfeit.sql — once a tournament has started (running or done):
--   1. the review status of a team (accepted / rejected / waitlisted / pending) can no longer change;
--   2. the only possible change is a FORFEIT of a team for the rest of the tournament: its matches still to play
--      (or in progress) are recorded as lost (the opponent gets the sport's forfeit score, the team 0).
-- A forfeiting team stays 'accepted' and in its pool, so it keeps appearing in the standings with its losses.

alter table public.teams add column forfeited_at timestamptz;
alter table public.matches add column forfeit_team_id uuid references public.teams (id);

-- ---------------------------------------------------------------------------
-- teams_guard: status frozen once started; forfeited_at only set through forfeit_team() by an organizer
-- (replaces the function of 0009; the rest is unchanged)
-- ---------------------------------------------------------------------------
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
    -- a forfeit exists only in a running tournament and cannot be undone
    if new.forfeited_at is distinct from old.forfeited_at
       and (v_status <> 'running' or new.forfeited_at is null) then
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

-- ---------------------------------------------------------------------------
-- matches_guard_started: a forfeited match keeps its result (replaces the function of 0011)
-- ---------------------------------------------------------------------------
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
       or new.ends_at is distinct from old.ends_at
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

-- ---------------------------------------------------------------------------
-- forfeit_team(team, winner score): ONE transaction, with the caller's rights (RLS and the guards still apply).
-- Returns the number of matches recorded as lost.
-- ---------------------------------------------------------------------------
create function public.forfeit_team(p_team_id uuid, p_winner_score integer)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_team public.teams%rowtype;
  v_status text;
  v_count integer;
begin
  if p_winner_score is null or p_winner_score < 1 or p_winner_score > 999 then
    raise exception 'invalid_forfeit' using errcode = '22023';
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
  if v_team.status <> 'accepted' or v_team.forfeited_at is not null then
    raise exception 'invalid_forfeit' using errcode = '22023';
  end if;

  update public.teams set forfeited_at = now() where id = p_team_id;

  update public.matches
     set status = 'done',
         score_a = case when team_a = p_team_id then 0 else p_winner_score end,
         score_b = case when team_b = p_team_id then 0 else p_winner_score end,
         set_scores = null,
         forfeit_team_id = p_team_id
   where tournament_id = v_team.tournament_id
     and (team_a = p_team_id or team_b = p_team_id)
     and status in ('scheduled', 'in_progress');
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.forfeit_team(uuid, integer) from public;
grant execute on function public.forfeit_team(uuid, integer) to authenticated;
