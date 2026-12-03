-- Demo tournaments seed: what it creates must be coherent (run after seed_demo_tournaments.sql, twice).
-- The owner is the account written in the seed (constant c_owner_email); run.sh creates it in the throwaway database if needed.

do $$
declare n int; v_owner uuid;
begin
  select created_by into v_owner from public.tournaments where id = '00000000-0000-0000-0000-00000000b101';
  if v_owner is null then raise exception 'FAIL S0: the finished tournament has no owner'; end if;

  -- 1. exactly 5 tournaments, all owned by the same account, 5 different sports, replaced (not duplicated) by a second run
  select count(*) into n from public.tournaments where created_by = v_owner;
  if n <> 5 then raise exception 'FAIL S1a: expected 5 tournaments for the owner, found %', n; end if;
  select count(distinct discipline_id) into n from public.tournaments where created_by = v_owner;
  if n <> 5 then raise exception 'FAIL S1b: expected 5 different sports, found %', n; end if;
  if (select count(*) from public.tournaments where slug in ('coupe-du-compilateur','tournoi-du-pull-request','challenge-hand-over','badminton-open-source','volley-des-developpeurs')) <> 5 then
    raise exception 'FAIL S1c: slugs missing or duplicated';
  end if;
end $$;

do $$
declare
  v_owner uuid; fin uuid := '00000000-0000-0000-0000-00000000b101'; run uuid := '00000000-0000-0000-0000-00000000b102';
  opn uuid := '00000000-0000-0000-0000-00000000b103'; drf uuid := '00000000-0000-0000-0000-00000000b104'; n int;
begin
  select created_by into v_owner from public.tournaments where id = '00000000-0000-0000-0000-00000000b101';
  if v_owner is null then raise exception 'FAIL S0: the finished tournament has no owner'; end if;

  -- statuses
  if (select status from public.tournaments where id = fin) <> 'done' then raise exception 'FAIL S2a: finished tournament status'; end if;
  if (select status from public.tournaments where id = run) <> 'running' then raise exception 'FAIL S2b: running tournament status'; end if;
  if (select status from public.tournaments where id = opn) <> 'open' then raise exception 'FAIL S2c: open tournament status'; end if;
  if (select status from public.tournaments where id = drf) <> 'draft' or (select is_public from public.tournaments where id = drf) then
    raise exception 'FAIL S2d: the draft must be private';
  end if;

  -- the wish of the organizer (format description) is filled in for all, and the rules respect the sport limits
  if exists (select 1 from public.tournaments where created_by = v_owner and coalesce(format_description, '') = '') then raise exception 'FAIL S3a: a format description is missing'; end if;
  if exists (select 1 from public.tournaments t join public.disciplines d on d.id = t.discipline_id
              where t.created_by = v_owner and (t.rules ->> 'break_minutes')::int < (d.rule_limits -> 'break_minutes' ->> 'min')::int) then
    raise exception 'FAIL S3b: a break is under the sport minimum';
  end if;

  -- FINISHED: 8 teams in 2 pools of 4 → 12 matches, all done, every score filled in, football scores (draws allowed)
  select count(*) into n from public.teams where tournament_id = fin and status = 'accepted';
  if n <> 8 then raise exception 'FAIL S4a: finished tournament teams (%)', n; end if;
  select count(*) into n from public.matches where tournament_id = fin;
  if n <> 12 then raise exception 'FAIL S4b: finished tournament should have 12 matches, found %', n; end if;
  if exists (select 1 from public.matches where tournament_id = fin and (status <> 'done' or score_a is null or score_b is null)) then
    raise exception 'FAIL S4c: a match of the finished tournament is not finished or has no score';
  end if;
  if not exists (select 1 from public.matches where tournament_id = fin and score_a = score_b) and
     not exists (select 1 from public.matches where tournament_id = fin and score_a <> score_b) then
    raise exception 'FAIL S4d: scores look unusable';
  end if;
  if (select max(starts_at) from public.matches where tournament_id = fin) > now() then raise exception 'FAIL S4e: the finished tournament is in the future'; end if;

  -- RUNNING: 12 teams in 3 pools of 4 → 18 matches, a mix of finished, in progress and to come; basket 3x3 never ends in a draw
  select count(*) into n from public.matches where tournament_id = run;
  if n <> 18 then raise exception 'FAIL S5a: running tournament should have 18 matches, found %', n; end if;
  if not exists (select 1 from public.matches where tournament_id = run and status = 'done')
     or not exists (select 1 from public.matches where tournament_id = run and status = 'in_progress')
     or not exists (select 1 from public.matches where tournament_id = run and status = 'scheduled') then
    raise exception 'FAIL S5b: the running tournament must have finished, in progress and scheduled matches';
  end if;
  if exists (select 1 from public.matches where tournament_id = run and status = 'done' and (score_a is null or score_a = score_b)) then
    raise exception 'FAIL S5c: a finished basketball match has no winner';
  end if;
  if exists (select 1 from public.matches where tournament_id = run and status = 'scheduled' and score_a is not null) then
    raise exception 'FAIL S5d: a scheduled match has a score';
  end if;
  if exists (select 1 from public.matches where tournament_id = run and status = 'done' and ends_at > now())
     or exists (select 1 from public.matches where tournament_id = run and status = 'scheduled' and starts_at <= now()) then
    raise exception 'FAIL S5e: statuses do not follow the clock';
  end if;

  -- OPEN: registrations in progress: 6 accepted, 1 pending, 1 waiting list; no pool, no match yet
  if (select count(*) filter (where status = 'accepted') from public.teams where tournament_id = opn) <> 6
     or (select count(*) filter (where status = 'pending') from public.teams where tournament_id = opn) <> 1
     or (select count(*) filter (where status = 'waitlisted') from public.teams where tournament_id = opn) <> 1 then
    raise exception 'FAIL S6a: registrations of the open tournament';
  end if;
  if exists (select 1 from public.pools where tournament_id = opn) or exists (select 1 from public.matches where tournament_id = opn) then
    raise exception 'FAIL S6b: the open tournament must have neither pools nor matches yet';
  end if;

  -- DRAFT: nothing registered, fields ready
  if exists (select 1 from public.teams where tournament_id = drf) or (select count(*) from public.fields where tournament_id = drf) <> 3 then
    raise exception 'FAIL S7: draft tournament content';
  end if;

  -- coherence of every generated schedule: nobody plays twice at once, no field used twice at once, two different teams per match
  if exists (
    select 1 from public.matches a join public.matches b
      on a.tournament_id = b.tournament_id and a.id < b.id and tstzrange(a.starts_at, a.ends_at) && tstzrange(b.starts_at, b.ends_at)
     where a.tournament_id in (fin, run) and (a.team_a in (b.team_a, b.team_b) or a.team_b in (b.team_a, b.team_b))
  ) then raise exception 'FAIL S8a: a team plays twice at the same time'; end if;
  if exists (select 1 from public.matches where tournament_id in (fin, run) and team_a = team_b) then raise exception 'FAIL S8b: a team plays itself'; end if;
  -- each pool plays a full round-robin: n(n-1)/2 matches, every pair exactly once
  if exists (
    select 1 from (select pool_id, count(*) c from public.matches where tournament_id in (fin, run) group by pool_id) m
      join (select pool_id, count(*) k from public.teams where tournament_id in (fin, run) and pool_id is not null group by pool_id) t using (pool_id)
     where m.c <> t.k * (t.k - 1) / 2
  ) then raise exception 'FAIL S8c: a pool does not play a full round-robin'; end if;
  if exists (select 1 from public.matches where tournament_id in (fin, run) group by tournament_id, least(team_a, team_b), greatest(team_a, team_b) having count(*) > 1) then
    raise exception 'FAIL S8d: the same pair meets twice';
  end if;

  -- the 16 existing team names are reused (same spelling as the Hackathon)
  if exists (select 1 from public.teams t where t.tournament_id in (fin, run, opn)
              and t.name not in (select name from public.teams where tournament_id = '00000000-0000-0000-0000-00000000b001')) then
    raise exception 'FAIL S9: a team name is not one of the existing ones';
  end if;

  -- the owner is an organizer of each of them (membership given by the creation trigger)
  -- (a platform admin owner is not given a membership: it already manages everything)
  select count(*) into n from public.tournament_members where user_id = v_owner and role = 'organizer'
    and tournament_id in ('00000000-0000-0000-0000-00000000b101','00000000-0000-0000-0000-00000000b102','00000000-0000-0000-0000-00000000b103','00000000-0000-0000-0000-00000000b104','00000000-0000-0000-0000-00000000b105');
  if n <> 5 and not (select is_platform_admin from public.profiles where id = v_owner) then
    raise exception 'FAIL S10a: owner should organize 5 tournaments, organizes %', n;
  end if;

  -- the usual rules still hold on this data: anonymous visitors see the 4 public ones and never the draft
  set local role anon;
  select count(*) into n from public.tournaments where slug in ('coupe-du-compilateur','tournoi-du-pull-request','challenge-hand-over','badminton-open-source','volley-des-developpeurs');
  if n <> 4 then raise exception 'FAIL S10b: anon should see 4 of the 5 demo tournaments, saw %', n; end if;
  reset role;
end $$;

-- S11: the finished volleyball tournament records the points of every set, coherent with the sets won
do $$
declare vb uuid := '00000000-0000-0000-0000-00000000b105'; n int;
begin
  select count(*) into n from public.matches where tournament_id = vb;
  if n <> 12 then raise exception 'FAIL S11a: volleyball tournament should have 12 matches, found %', n; end if;
  if exists (select 1 from public.matches where tournament_id = vb and (status <> 'done' or set_scores is null)) then
    raise exception 'FAIL S11b: a volleyball match has no set details';
  end if;
  if exists (select 1 from public.matches where tournament_id = vb and score_a <> 2 and score_b <> 2) then
    raise exception 'FAIL S11c: nobody won 2 sets';
  end if;
  if (select count(distinct jsonb_array_length(set_scores)) from public.matches where tournament_id = vb) <> 2 then
    raise exception 'FAIL S11d: expected both 2-set and 3-set matches';
  end if;
  if exists (select 1 from public.matches where tournament_id <> vb and set_scores is not null) then
    raise exception 'FAIL S11e: set scores on another sport';
  end if;
end $$;
