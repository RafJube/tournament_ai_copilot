-- Demo tournaments seed: what it creates must be coherent (run after seed_demo_tournaments.sql, twice).
-- 9 tournaments: 3 per status (finished b201-b203, running b204-b206, open b207-b209), 1, 2 and 3 rounds each, owned by the account of the seed.

do $$
declare
  v_owner constant uuid := '7ad43a69-302b-4dd2-af68-380ce4d44a49';
  n int; t uuid; r record;
begin
  -- 1. exactly the 9 tournaments, all owned by that account, the 3 sports, replaced (not duplicated) by a second run
  select count(*) into n from public.tournaments where created_by = v_owner;
  if n <> 9 then raise exception 'FAIL S1a: expected 9 tournaments for the owner, found %', n; end if;
  if (select count(distinct discipline_id) from public.tournaments where created_by = v_owner) <> 3 then raise exception 'FAIL S1b: expected 3 sports'; end if;
  if (select count(*) from public.tournaments where id::text like '00000000-0000-0000-0000-00000000b1%') <> 0 then raise exception 'FAIL S1c: an old demo tournament is still there'; end if;
  if (select count(*) filter (where status = 'done') from public.tournaments where created_by = v_owner) <> 3
     or (select count(*) filter (where status = 'running') from public.tournaments where created_by = v_owner) <> 3
     or (select count(*) filter (where status = 'open') from public.tournaments where created_by = v_owner) <> 3 then
    raise exception 'FAIL S1d: 3 tournaments per status expected';
  end if;
  -- each status has one tournament of 1, 2 and 3 rounds
  for r in select status from (values ('done'), ('running'), ('open')) s(status) loop
    if (select array_agg(distinct (rules -> 'rounds' ->> 'count')::int order by (rules -> 'rounds' ->> 'count')::int) from public.tournaments where created_by = v_owner and status = r.status) <> array[1,2,3] then
      raise exception 'FAIL S1e: % must have tournaments of 1, 2 and 3 rounds', r.status;
    end if;
  end loop;
  -- the sport follows the number of rounds
  if exists (select 1 from public.tournaments x join public.disciplines d on d.id = x.discipline_id where x.created_by = v_owner
              and d.slug <> case (x.rules -> 'rounds' ->> 'count') when '1' then 'volleyball' when '2' then 'basketball-3x3' else 'football-5' end) then
    raise exception 'FAIL S1f: the sport does not follow the number of rounds';
  end if;
  -- everything public, a wish for the format, a membership for the owner
  if exists (select 1 from public.tournaments where created_by = v_owner and (not is_public or coalesce(format_description, '') = '')) then raise exception 'FAIL S1g: private or without a wish'; end if;
  if exists (select 1 from public.tournaments x join public.disciplines d on d.id = x.discipline_id
              where x.created_by = v_owner and (x.rules ->> 'break_minutes')::int < (d.rule_limits -> 'break_minutes' ->> 'min')::int) then
    raise exception 'FAIL S1h: a break is under the sport minimum';
  end if;
  select count(*) into n from public.tournament_members where user_id = v_owner and role = 'organizer' and tournament_id in (select id from public.tournaments where created_by = v_owner);
  if n <> 9 and not (select is_platform_admin from public.profiles where id = v_owner) then raise exception 'FAIL S1i: owner should organize 9 tournaments, organizes %', n; end if;

  -- 2. every tournament has its three AI proposals, the first one chosen
  if (select count(*) from public.format_proposal_requests where tournament_id in (select id from public.tournaments where created_by = v_owner)
        and status = 'done' and chosen_index = 0 and jsonb_array_length(result -> 'accepted') = 3) <> 9 then
    raise exception 'FAIL S2: every tournament must have 3 AI proposals, the first chosen';
  end if;

  -- 3. OPEN: registrations in progress, fewer accepted teams than the capacity, no pool, no match
  for r in select id, capacity from public.tournaments where created_by = v_owner and status = 'open' loop
    if (select count(*) filter (where status = 'accepted') from public.teams where tournament_id = r.id) >= r.capacity
       or (select count(*) filter (where status = 'pending') from public.teams where tournament_id = r.id) = 0
       or (select count(*) filter (where status = 'waitlisted') from public.teams where tournament_id = r.id) = 0 then
      raise exception 'FAIL S3a: registrations of an open tournament';
    end if;
    if exists (select 1 from public.pools where tournament_id = r.id) or exists (select 1 from public.matches where tournament_id = r.id) then
      raise exception 'FAIL S3b: an open tournament must have neither pools nor matches yet';
    end if;
  end loop;

  -- 4. FINISHED and RUNNING: counts of the plan, by number of rounds
  for r in select x.id, x.status, (x.rules -> 'rounds' ->> 'count')::int as rounds, x.capacity from public.tournaments x where x.created_by = v_owner and x.status in ('done', 'running') loop
    -- all the teams accepted and dealt into round-1 pools
    if (select count(*) from public.teams where tournament_id = r.id and status = 'accepted' and pool_id is not null) <> r.capacity then raise exception 'FAIL S4a: the teams are not all in a pool'; end if;
    -- round 1: each pool plays a full round-robin
    if exists (
      select 1 from (select pool_id, count(*) c from public.matches where tournament_id = r.id and tour = 1 group by pool_id) m
        join (select pool_id, count(*) k from public.teams where tournament_id = r.id group by pool_id) tp using (pool_id)
       where m.c <> tp.k * (tp.k - 1) / 2) then raise exception 'FAIL S4b: a round-1 pool does not play a full round-robin'; end if;
    -- the whole plan is there from the start: matches of every round
    if (select count(distinct tour) from public.matches where tournament_id = r.id) <> r.rounds then raise exception 'FAIL S4c: matches of every round expected (%)', r.rounds; end if;
    -- a later round starts after the previous one is over (rounds follow each other)
    if exists (select 1 from public.matches a join public.matches b on b.tournament_id = a.tournament_id and b.tour = a.tour + 1 and b.starts_at < a.ends_at where a.tournament_id = r.id) then
      raise exception 'FAIL S4d: a round starts before the previous one ends';
    end if;
    -- a match with an unknown team says where it comes from; a known team of a later round has its source too
    if exists (select 1 from public.matches where tournament_id = r.id and tour > 1 and ((team_a is null and source_a is null) or (team_b is null and source_b is null) or source_a is null or source_b is null)) then
      raise exception 'FAIL S4e: a later-round match has no source';
    end if;
    if exists (select 1 from public.matches where tournament_id = r.id and tour = 1 and (source_a is not null or source_b is not null)) then raise exception 'FAIL S4f: a round-1 match has a source'; end if;
    -- nobody plays twice at once, a team never plays itself, no draw in a bracket
    if exists (select 1 from public.matches a join public.matches b on a.tournament_id = b.tournament_id and a.id < b.id and tstzrange(a.starts_at, a.ends_at) && tstzrange(b.starts_at, b.ends_at)
                where a.tournament_id = r.id and (a.team_a in (b.team_a, b.team_b) or a.team_b in (b.team_a, b.team_b))) then raise exception 'FAIL S4g: a team plays twice at the same time'; end if;
    if exists (select 1 from public.matches where tournament_id = r.id and team_a = team_b) then raise exception 'FAIL S4h: a team plays itself'; end if;
    if exists (select 1 from public.matches where tournament_id = r.id and stage = 'knockout' and status = 'done' and score_a = score_b) then raise exception 'FAIL S4i: a bracket match is a draw'; end if;
    -- the same pair meets once in a pool round
    if exists (select 1 from public.matches where tournament_id = r.id and stage = 'pool' and team_a is not null and team_b is not null
                group by tour, least(team_a, team_b), greatest(team_a, team_b) having count(*) > 1) then raise exception 'FAIL S4j: the same pair meets twice'; end if;
    -- a scheduled match has no score; a finished one has one
    if exists (select 1 from public.matches where tournament_id = r.id and ((status = 'scheduled' and (score_a is not null or score_b is not null)) or (status = 'done' and (score_a is null or score_b is null)))) then
      raise exception 'FAIL S4k: scores do not follow the statuses';
    end if;
  end loop;

  -- 5. shape of each round count: 1 round = pools only; 2 = pools + a bracket of 8 (7 matches); 3 = pools, 2 pools of 4 (12 matches), a bracket of 4 (3 matches)
  for r in select x.id, (x.rules -> 'rounds' ->> 'count')::int as rounds, x.status from public.tournaments x where x.created_by = v_owner and x.status in ('done', 'running') loop
    if r.rounds = 1 and exists (select 1 from public.matches where tournament_id = r.id and tour > 1) then raise exception 'FAIL S5a: a 1-round tournament has a later round'; end if;
    if r.rounds = 2 and ((select count(*) from public.matches where tournament_id = r.id and tour = 2 and stage = 'knockout') <> 7
        or (select count(*) from public.matches where tournament_id = r.id and tour = 1) <> 24) then raise exception 'FAIL S5b: a 2-round tournament must have 24 pool matches and a bracket of 7'; end if;
    if r.rounds = 3 and ((select count(*) from public.matches where tournament_id = r.id and tour = 2 and stage = 'pool') <> 12
        or (select count(*) from public.matches where tournament_id = r.id and tour = 3 and stage = 'knockout') <> 3
        or (select count(*) from public.pools where tournament_id = r.id and tour = 2) <> 2) then raise exception 'FAIL S5c: a 3-round tournament must have 2 pools of round 2 (12 matches) and a bracket of 3 matches'; end if;
  end loop;

  -- 6. FINISHED: every match played, in the past
  if exists (select 1 from public.matches m join public.tournaments x on x.id = m.tournament_id where x.created_by = v_owner and x.status = 'done' and (m.status <> 'done' or m.ends_at > now())) then
    raise exception 'FAIL S6a: a match of a finished tournament is not finished';
  end if;
  -- the finished tournaments of 2 and 3 rounds have a champion: the final is decided and the teams of every round were filled in
  if exists (select 1 from public.matches m join public.tournaments x on x.id = m.tournament_id where x.created_by = v_owner and x.status = 'done' and (m.team_a is null or m.team_b is null)) then
    raise exception 'FAIL S6b: a finished tournament has a match with an unknown team';
  end if;

  -- 7. RUNNING: finished, in progress and scheduled matches, following the clock
  for r in select id from public.tournaments where created_by = v_owner and status = 'running' loop
    if not exists (select 1 from public.matches where tournament_id = r.id and status = 'done')
       or not exists (select 1 from public.matches where tournament_id = r.id and status = 'in_progress')
       or not exists (select 1 from public.matches where tournament_id = r.id and status = 'scheduled') then
      raise exception 'FAIL S7a: a running tournament must have finished, in progress and scheduled matches';
    end if;
    if exists (select 1 from public.matches where tournament_id = r.id and status = 'done' and ends_at > now())
       or exists (select 1 from public.matches where tournament_id = r.id and status = 'scheduled' and starts_at <= now())
       or exists (select 1 from public.matches where tournament_id = r.id and status = 'in_progress' and (starts_at > now() or ends_at <= now())) then
      raise exception 'FAIL S7b: statuses do not follow the clock';
    end if;
  end loop;
  -- running, later rounds still to be determined: the last round has teams to be determined and its final is not played
  for r in select id, (rules -> 'rounds' ->> 'count')::int as rounds from public.tournaments where created_by = v_owner and status = 'running' and (rules -> 'rounds' ->> 'count')::int > 1 loop
    if not exists (select 1 from public.matches where tournament_id = r.id and tour = r.rounds and (team_a is null or team_b is null)) then
      raise exception 'FAIL S7c: the last round of a running tournament must still have teams to be determined';
    end if;
    -- the final is not played yet
    if exists (select 1 from public.matches f where f.tournament_id = r.id and f.stage = 'knockout' and f.round_no = (select max(round_no) from public.matches where tournament_id = r.id and stage = 'knockout') and f.status <> 'scheduled') then
      raise exception 'FAIL S7d: the final of a running tournament has started';
    end if;
  end loop;

  -- 8. team names: the 16 existing ones, one per team of a tournament
  if exists (select 1 from public.teams x where x.tournament_id in (select id from public.tournaments where created_by = v_owner)
              and x.name not in (select name from public.teams where tournament_id = '00000000-0000-0000-0000-00000000b001')) then
    raise exception 'FAIL S8: a team name is not one of the existing ones';
  end if;

  -- 9. anonymous visitors see the 9 public tournaments
  set local role anon;
  select count(*) into n from public.tournaments where id::text like '00000000-0000-0000-0000-00000000b2%';
  if n <> 9 then raise exception 'FAIL S9: anon should see the 9 demo tournaments, saw %', n; end if;
  reset role;
end $$;

-- S10: the volleyball tournaments record the points of every set, coherent with the sets won
do $$
declare v_owner constant uuid := '7ad43a69-302b-4dd2-af68-380ce4d44a49';
begin
  if exists (select 1 from public.matches m join public.tournaments x on x.id = m.tournament_id join public.disciplines d on d.id = x.discipline_id
              where x.created_by = v_owner and d.slug = 'volleyball' and m.status in ('done', 'in_progress') and m.set_scores is null) then
    raise exception 'FAIL S10a: a volleyball match has no set details';
  end if;
  if exists (select 1 from public.matches m join public.tournaments x on x.id = m.tournament_id join public.disciplines d on d.id = x.discipline_id
              where x.created_by = v_owner and d.slug = 'volleyball' and m.status = 'done' and score_a <> 2 and score_b <> 2) then
    raise exception 'FAIL S10b: nobody won 2 sets';
  end if;
  if (select count(distinct jsonb_array_length(m.set_scores)) from public.matches m where m.tournament_id = '00000000-0000-0000-0000-00000000b201') <> 2 then
    raise exception 'FAIL S10c: expected both 2-set and 3-set matches in the finished volleyball tournament';
  end if;
  if exists (select 1 from public.matches m join public.tournaments x on x.id = m.tournament_id join public.disciplines d on d.id = x.discipline_id
              where x.created_by = v_owner and d.slug <> 'volleyball' and m.set_scores is not null) then
    raise exception 'FAIL S10d: set scores on another sport';
  end if;
end $$;
