-- RLS / constraints tests. Plain SQL (no pgTAP). Any failed assertion raises and aborts the run.
-- Fixtures: seed_accounts.sql + seed_tournament.sql (tournament b001, admin a001, organizer a002, manager a003).

-- extra fixtures: second tournament (organizer a004), private draft tournament, extra manager a005
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000a004', 'organizer2@demo.test', '{}'),
  ('00000000-0000-0000-0000-00000000a005', 'manager2@demo.test', '{}');

insert into public.tournaments (id, slug, name, discipline_id, starts_at, capacity, rules, status, is_public) values
  ('00000000-0000-0000-0000-00000000b002', 'other-open', 'Autre tournoi', '00000000-0000-0000-0000-00000000d001', '2027-07-01 09:00+02', 1, '{"pool_count": 1}', 'open', true),
  ('00000000-0000-0000-0000-00000000b003', 'private-draft', 'Brouillon privé', '00000000-0000-0000-0000-00000000d001', '2027-08-01 09:00+02', 4, '{}', 'draft', false);
insert into public.tournament_members values
  ('00000000-0000-0000-0000-00000000b002', '00000000-0000-0000-0000-00000000a004', 'organizer', now());

-- T1 anonymous visitor ------------------------------------------------------
do $$
declare n int;
begin
  set local role anon;
  select count(*) into n from public.tournaments;
  if n <> 2 then raise exception 'FAIL T1a: anon should see 2 public tournaments, saw %', n; end if;
  select count(*) into n from public.matches;
  if n <> 24 then raise exception 'FAIL T1b: anon should see 24 matches, saw %', n; end if;
  select count(*) into n from public.public_teams where tournament_id = '00000000-0000-0000-0000-00000000b001';
  if n <> 16 then raise exception 'FAIL T1c: anon should see 16 public teams, saw %', n; end if;
  begin
    perform 1 from public.teams limit 1;
    raise exception 'FAIL T1d: anon must not read teams';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.tournament_members limit 1;
    raise exception 'FAIL T1e: anon must not read members';
  exception when insufficient_privilege then null;
  end;
  reset role;
  if exists (select 1 from information_schema.columns
             where table_name = 'public_teams' and column_name in ('contact_email', 'manager_id')) then
    raise exception 'FAIL T1f: public_teams leaks personal data';
  end if;
end $$;

-- T2 team manager -----------------------------------------------------------
do $$
declare n int;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a003', true);
  set local role authenticated;
  select count(*) into n from public.teams;
  if n <> 1 then raise exception 'FAIL T2a: manager should see only own team, saw %', n; end if;
  update public.teams set contact_email = 'new@demo.test' where id = '00000000-0000-0000-0000-0000000e0001';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL T2b: manager must edit own team'; end if;
  update public.teams set name = 'Hack' where id = '00000000-0000-0000-0000-0000000e0002';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL T2c: manager edited another team'; end if;
  begin
    update public.teams set pool_id = '00000000-0000-0000-0000-00000000c002' where id = '00000000-0000-0000-0000-0000000e0001';
    raise exception 'FAIL T2d: manager changed pool';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.profiles set is_platform_admin = true where id = auth.uid();
    raise exception 'FAIL T2e: manager self-promoted to admin';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.tournament_members values ('00000000-0000-0000-0000-00000000b001', auth.uid(), 'organizer', now());
    raise exception 'FAIL T2f: manager self-assigned organizer';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.tournaments (slug, name, discipline_id, starts_at, is_public)
    values ('x', 'x', '00000000-0000-0000-0000-00000000d001', now(), true);
    raise exception 'FAIL T2g: a creator published a tournament at creation';
  exception when insufficient_privilege then null;
  end;
  reset role;
end $$;

-- T3 registration flow (manager a005) ---------------------------------------
do $$
declare n int;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a005', true);
  set local role authenticated;
  insert into public.teams (tournament_id, manager_id, name, contact_email)
  values ('00000000-0000-0000-0000-00000000b001', auth.uid(), 'Les Pingouins', 'pingouins@demo.test');
  begin
    insert into public.teams (tournament_id, manager_id, name, contact_email, status)
    values ('00000000-0000-0000-0000-00000000b001', auth.uid(), 'Triche', 't@demo.test', 'accepted');
    raise exception 'FAIL T3a: self-accepted registration';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.teams (tournament_id, manager_id, name, contact_email)
    values ('00000000-0000-0000-0000-00000000b001', '00000000-0000-0000-0000-00000000a003', 'Usurpation', 'u@demo.test');
    raise exception 'FAIL T3b: registered a team for another manager';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.teams (tournament_id, manager_id, name, contact_email)
    values ('00000000-0000-0000-0000-00000000b003', auth.uid(), 'Hors période', 'h@demo.test');
    raise exception 'FAIL T3c: registered in a non-open tournament';
  exception when insufficient_privilege then null;
  end;
  reset role;
  if not exists (select 1 from public.tournament_members
                 where user_id = '00000000-0000-0000-0000-00000000a005'
                   and tournament_id = '00000000-0000-0000-0000-00000000b001' and role = 'team_manager') then
    raise exception 'FAIL T3d: team_manager role not granted';
  end if;
end $$;

-- T4 organizers: own tournament vs isolation ---------------------------------
do $$
declare n int;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a002', true);
  set local role authenticated;
  select count(*) into n from public.teams where tournament_id = '00000000-0000-0000-0000-00000000b001';
  if n <> 17 then raise exception 'FAIL T4a: organizer should see 17 teams, saw %', n; end if;
  update public.teams set status = 'accepted' where name = 'Les Pingouins';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL T4b: organizer must accept a team'; end if;
  begin
    insert into public.tournaments (slug, name, discipline_id, starts_at, status)
    values ('y', 'y', '00000000-0000-0000-0000-00000000d001', now(), 'open');
    raise exception 'FAIL T4c: a creator opened a tournament at creation';
  exception when insufficient_privilege then null;
  end;
  reset role;

  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a004', true);
  set local role authenticated;
  select count(*) into n from public.teams where tournament_id = '00000000-0000-0000-0000-00000000b001';
  if n <> 0 then raise exception 'FAIL T4d: foreign organizer sees teams of another tournament (%)', n; end if;
  update public.matches set status = 'cancelled' where tournament_id = '00000000-0000-0000-0000-00000000b001';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL T4e: foreign organizer modified matches'; end if;
  update public.tournaments set name = 'Hack' where id = '00000000-0000-0000-0000-00000000b001';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL T4f: foreign organizer modified the tournament'; end if;
  begin
    insert into public.fields (tournament_id, name) values ('00000000-0000-0000-0000-00000000b001', 'Intrus');
    raise exception 'FAIL T4g: foreign organizer created a field';
  exception when insufficient_privilege then null;
  end;
  reset role;
end $$;

-- T5 platform admin ---------------------------------------------------------
do $$
declare n int;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  select count(*) into n from public.tournaments;
  if n <> 3 then raise exception 'FAIL T5a: admin should see 3 tournaments, saw %', n; end if;
  insert into public.tournaments (slug, name, discipline_id, starts_at, rules)
  values ('admin-created', 'Créé par admin', '00000000-0000-0000-0000-00000000d001', now(), '{"pool_count": 3}');
  reset role;
end $$;

-- T6 deterministic constraints (run as table owner: they must hold for everyone) ---
do $$
begin
  -- capacity: tournament b002 has capacity 1
  insert into public.teams (tournament_id, name, contact_email, status)
  values ('00000000-0000-0000-0000-00000000b002', 'T1', 'a@demo.test', 'accepted');
  begin
    insert into public.teams (tournament_id, name, contact_email, status)
    values ('00000000-0000-0000-0000-00000000b002', 'T2', 'b@demo.test', 'accepted');
    raise exception 'FAIL T6a: capacity exceeded';
  exception when check_violation then null;
  end;
  -- overlapping match on the same field
  begin
    insert into public.matches (tournament_id, field_id, team_a, team_b, starts_at, ends_at)
    values ('00000000-0000-0000-0000-00000000b001', '00000000-0000-0000-0000-00000000f001',
            '00000000-0000-0000-0000-0000000e0002', '00000000-0000-0000-0000-0000000e0003',
            '2027-06-12 09:30+02', '2027-06-12 10:15+02');
    raise exception 'FAIL T6b: overlapping match accepted';
  exception when exclusion_violation then null;
  end;
  -- cancelled matches do not block a field
  insert into public.matches (tournament_id, field_id, team_a, team_b, starts_at, ends_at, status)
  values ('00000000-0000-0000-0000-00000000b001', '00000000-0000-0000-0000-00000000f001',
          '00000000-0000-0000-0000-0000000e0002', '00000000-0000-0000-0000-0000000e0003',
          '2027-06-12 09:30+02', '2027-06-12 10:15+02', 'cancelled');
  -- cross-tournament references
  begin
    insert into public.matches (tournament_id, team_a, team_b, starts_at, ends_at)
    values ('00000000-0000-0000-0000-00000000b002',
            '00000000-0000-0000-0000-0000000e0001', '00000000-0000-0000-0000-0000000e0002',
            '2027-07-01 09:00+02', '2027-07-01 09:45+02');
    raise exception 'FAIL T6c: match across tournaments accepted';
  exception when foreign_key_violation then null;
  end;
  -- pool_count validation
  begin
    update public.tournaments set rules = '{"pool_count": 0}' where id = '00000000-0000-0000-0000-00000000b001';
    raise exception 'FAIL T6d: pool_count = 0 accepted';
  exception when check_violation then null;
  end;
  begin
    update public.tournaments set rules = '{"pool_count": 2.5}' where id = '00000000-0000-0000-0000-00000000b001';
    raise exception 'FAIL T6e: pool_count = 2.5 accepted';
  exception when check_violation then null;
  end;
  begin
    update public.tournaments set rules = '{"pool_count": "two"}' where id = '00000000-0000-0000-0000-00000000b001';
    raise exception 'FAIL T6f: non-numeric pool_count accepted';
  exception when check_violation then null;
  end;
end $$;

-- T5 self-service tournament creation (user a005) -------------------------------
do $$
declare n int; v_id uuid := gen_random_uuid(); v_other uuid;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a005', true);
  set local role authenticated;
  -- no RETURNING: the SELECT policy cannot see the row before the organizer membership trigger ran
  insert into public.tournaments (id, slug, name, discipline_id, starts_at, venue, capacity, rules, format_description)
  values (v_id, 'mon-tournoi', 'Mon tournoi', '00000000-0000-0000-0000-00000000d002', '2027-09-01 09:00+02',
          'Stade', 12, '{"break_minutes": 10}', '2 poules, matchs de 20 minutes');
  select count(*) into n from public.tournaments where id = v_id;
  if n <> 1 then raise exception 'FAIL T5a: creator cannot see own tournament'; end if;
  if not public.is_tournament_organizer(v_id) then raise exception 'FAIL T5b: creator is not organizer'; end if;
  if (select status from public.tournaments where id = v_id) <> 'draft' then raise exception 'FAIL T5c: not a draft'; end if;
  -- the creator manages fields of the new tournament
  insert into public.fields (tournament_id, name) values (v_id, 'Terrain 1');
  -- ...and may publish it (status + visibility)
  update public.tournaments set status = 'open', is_public = true where id = v_id;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL T5d: creator cannot publish'; end if;
  -- ownership, slug and sport are immutable for API users
  begin
    update public.tournaments set created_by = '00000000-0000-0000-0000-00000000a004' where id = v_id;
    raise exception 'FAIL T5e: created_by changed';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.tournaments set slug = 'vol' where id = v_id;
    raise exception 'FAIL T5f: slug changed';
  exception when insufficient_privilege then null;
  end;
  -- cannot create on behalf of someone else
  begin
    insert into public.tournaments (slug, name, discipline_id, starts_at, created_by)
    values ('usurp', 'usurp', '00000000-0000-0000-0000-00000000d001', now(), '00000000-0000-0000-0000-00000000a004');
    raise exception 'FAIL T5g: created a tournament for someone else';
  exception when insufficient_privilege then null;
  end;
  -- bounded sizes
  begin
    insert into public.tournaments (slug, name, discipline_id, starts_at, rules)
    values ('big', 'big', '00000000-0000-0000-0000-00000000d001', now(), jsonb_build_object('x', repeat('a', 5000)));
    raise exception 'FAIL T5h: oversized rules accepted';
  exception when check_violation then null;
  end;
  -- quota: 5 tournaments per account (1 already created above)
  for n in 2 .. 5 loop
    insert into public.tournaments (slug, name, discipline_id, starts_at)
    values ('quota-' || n, 'quota ' || n, '00000000-0000-0000-0000-00000000d001', now());
  end loop;
  begin
    insert into public.tournaments (slug, name, discipline_id, starts_at)
    values ('quota-6', 'quota 6', '00000000-0000-0000-0000-00000000d001', now());
    raise exception 'FAIL T5i: quota not enforced';
  exception when check_violation then null;
  end;
  -- marking tournaments as done must NOT free the quota
  update public.tournaments set status = 'done' where slug = 'quota-2';
  begin
    insert into public.tournaments (slug, name, discipline_id, starts_at)
    values ('quota-7', 'quota 7', '00000000-0000-0000-0000-00000000d001', now());
    raise exception 'FAIL T5j: quota freed by status done';
  exception when check_violation then null;
  end;
  -- field cap (50 per tournament; 1 exists)
  for n in 2 .. 50 loop
    insert into public.fields (tournament_id, name) values (v_id, 'T' || n);
  end loop;
  begin
    insert into public.fields (tournament_id, name) values (v_id, 'T51');
    raise exception 'FAIL T5k: field cap not enforced';
  exception when check_violation then null;
  end;
  reset role;

  -- isolation: another account does not see the creator's drafts, nor can manage the new tournament
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a004', true);
  set local role authenticated;
  select count(*) into n from public.tournaments where slug like 'quota-%';
  if n <> 0 then raise exception 'FAIL T5l: foreign user sees private drafts (%)', n; end if;
  update public.tournaments set name = 'piraté' where id = v_id;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL T5m: foreign user modified a tournament'; end if;
  reset role;

  -- anonymous visitors cannot create
  set local role anon;
  begin
    insert into public.tournaments (slug, name, discipline_id, starts_at)
    values ('anon', 'anon', '00000000-0000-0000-0000-00000000d001', now());
    raise exception 'FAIL T5n: anon created a tournament';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- platform admin: no quota, no membership added, may publish directly
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  for n in 1 .. 7 loop
    insert into public.tournaments (slug, name, discipline_id, starts_at, status, is_public)
    values ('admin-' || n, 'admin ' || n, '00000000-0000-0000-0000-00000000d001', now(), 'open', true);
  end loop;
  reset role;
  if exists (select 1 from public.tournament_members where user_id = '00000000-0000-0000-0000-00000000a001') then
    raise exception 'FAIL T5o: admin got a useless membership';
  end if;
end $$;

-- T6 editing a tournament: everything in draft, sport locked afterwards (organizer a004) ------
do $$
declare n int; v_id uuid := gen_random_uuid();
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a004', true);
  set local role authenticated;
  insert into public.tournaments (id, slug, name, discipline_id, starts_at, capacity)
  values (v_id, 'edit-me', 'Edit me', '00000000-0000-0000-0000-00000000d001', '2027-10-01 09:00+02', 8);

  -- draft: every editable parameter, sport included
  update public.tournaments
     set name = 'Renamed', venue = 'Salle B', starts_at = '2027-10-02 10:00+02', capacity = 12,
         rules = '{"break_minutes": 20, "pool_count": 2}', format_description = 'new text',
         discipline_id = '00000000-0000-0000-0000-00000000d002'
   where id = v_id;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL T6a: organizer cannot edit a draft'; end if;
  if (select discipline_id from public.tournaments where id = v_id) <> '00000000-0000-0000-0000-00000000d002' then
    raise exception 'FAIL T6b: sport not changed in draft';
  end if;

  -- capacity cannot go below the accepted teams
  insert into public.teams (tournament_id, name, contact_email, status) values
    (v_id, 'E1', 'e1@demo.test', 'accepted'), (v_id, 'E2', 'e2@demo.test', 'accepted');
  begin
    update public.tournaments set capacity = 1 where id = v_id;
    raise exception 'FAIL T6c: capacity below accepted teams accepted';
  exception when check_violation then null;
  end;
  update public.tournaments set capacity = 2 where id = v_id;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL T6d: capacity equal to accepted teams refused'; end if;

  -- once published the sport is locked, other parameters stay editable
  update public.tournaments set status = 'open' where id = v_id;
  begin
    update public.tournaments set discipline_id = '00000000-0000-0000-0000-00000000d003' where id = v_id;
    raise exception 'FAIL T6e: sport changed on a published tournament';
  exception when insufficient_privilege then null;
  end;
  update public.tournaments set name = 'Still editable' where id = v_id;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL T6f: rename refused after publication'; end if;
  -- back to draft: the sport is editable again
  update public.tournaments set status = 'draft' where id = v_id;
  update public.tournaments set discipline_id = '00000000-0000-0000-0000-00000000d003' where id = v_id;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL T6g: sport locked after returning to draft'; end if;
  reset role;

  -- a foreign account cannot edit it, even in draft
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a005', true);
  set local role authenticated;
  update public.tournaments set discipline_id = '00000000-0000-0000-0000-00000000d001', name = 'piraté' where id = v_id;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL T6h: foreign account edited a tournament'; end if;
  reset role;
end $$;

-- T7 sports: managed by the platform admin only --------------------------------------------
do $$
declare n int;
begin
  -- a signed-in non-admin can read sports but not change them
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a002', true);
  set local role authenticated;
  select count(*) into n from public.disciplines;
  if n < 5 then raise exception 'FAIL T7a: sports not readable (%)', n; end if;
  update public.disciplines set name = 'piraté' where slug = 'volleyball';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL T7b: non-admin edited a sport'; end if;
  begin
    insert into public.disciplines (slug, name, default_rules) values ('pirate', 'Pirate', '{"match_duration_minutes": 10}');
    raise exception 'FAIL T7c: non-admin created a sport';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- anonymous visitors read but never write
  set local role anon;
  select count(*) into n from public.disciplines;
  if n < 5 then raise exception 'FAIL T7d: anon cannot read sports'; end if;
  begin
    update public.disciplines set name = 'piraté';
    raise exception 'FAIL T7e: anon edited a sport';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- the platform admin creates and edits sports; the slug stays immutable
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  insert into public.disciplines (slug, name, default_rules, rule_limits)
  values ('padel', 'Padel', '{"match_duration_minutes": 60}', '{"match_duration_minutes": {"min": 30, "max": 90}}');
  update public.disciplines set name = 'Padel (double)', rule_limits = '{"pool_count": {"min": 1, "max": 4}}' where slug = 'padel';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL T7f: admin cannot edit a sport'; end if;
  begin
    update public.disciplines set slug = 'padel-2' where slug = 'padel';
    raise exception 'FAIL T7g: slug changed';
  exception when insufficient_privilege then null;
  end;
  -- constraints keep the rules usable
  begin
    update public.disciplines set default_rules = '{"break_minutes": 5}' where slug = 'padel';
    raise exception 'FAIL T7h: default rules without a match duration accepted';
  exception when check_violation then null;
  end;
  begin
    update public.disciplines set rule_limits = '[]' where slug = 'padel';
    raise exception 'FAIL T7i: limits that are not an object accepted';
  exception when check_violation then null;
  end;
  begin
    update public.disciplines set rule_limits = jsonb_build_object('x', repeat('a', 5000)) where slug = 'padel';
    raise exception 'FAIL T7j: oversized limits accepted';
  exception when check_violation then null;
  end;
  reset role;
end $$;

-- T8 the platform admin edits and creates any tournament, at any status ----------------------
do $$
declare n int;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  -- b001 is open and belongs to another organizer: the admin changes everything, sport included
  update public.tournaments
     set name = 'Admin edit', venue = 'Ailleurs', capacity = 30, starts_at = '2027-06-13 10:00+02',
         rules = '{"pool_count": 4, "format": "round_robin", "break_minutes": 20}', format_description = 'admin text',
         discipline_id = '00000000-0000-0000-0000-00000000d002'
   where id = '00000000-0000-0000-0000-00000000b001';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL T8a: admin cannot edit an open tournament of someone else'; end if;
  -- ...but never below the accepted teams (rule for everyone)
  begin
    update public.tournaments set capacity = 3 where id = '00000000-0000-0000-0000-00000000b001';
    raise exception 'FAIL T8b: admin set a capacity below the accepted teams';
  exception when check_violation then null;
  end;
  -- every tournament is reachable, including private drafts of others
  select count(*) into n from public.tournaments where slug in ('private-draft', 'mon-tournoi');
  if n <> 2 then raise exception 'FAIL T8c: admin does not see all tournaments (%)', n; end if;
  -- the admin also manages fields and teams of any tournament
  insert into public.fields (tournament_id, name) values ('00000000-0000-0000-0000-00000000b002', 'Terrain admin');
  reset role;
end $$;

-- T9 AI format proposal requests: organizers only, 5 per 24 h ----------------------------------
do $$
declare n int; v_id uuid;
begin
  -- a002 organizes b001; a004 organizes b002; a003 is only a team manager of b001
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a002', true);
  set local role authenticated;
  for n in 1 .. 5 loop
    insert into public.format_proposal_requests (tournament_id) values ('00000000-0000-0000-0000-00000000b001');
  end loop;
  begin
    insert into public.format_proposal_requests (tournament_id) values ('00000000-0000-0000-0000-00000000b001');
    raise exception 'FAIL T9a: quota not enforced';
  exception when check_violation then null;
  end;
  -- the organizer stores a result and a choice on his own request
  update public.format_proposal_requests set status = 'done', result = '{"accepted": []}', chosen_index = 0
   where id = (select id from public.format_proposal_requests order by created_at limit 1);
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL T9b: organizer cannot store a result'; end if;
  begin
    update public.format_proposal_requests set requested_by = '00000000-0000-0000-0000-00000000a004';
    raise exception 'FAIL T9c: requested_by changed';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.format_proposal_requests set result = jsonb_build_object('x', repeat('a', 31000));
    raise exception 'FAIL T9d: oversized result accepted';
  exception when check_violation then null;
  end;
  reset role;

  -- a user who does not organize the tournament can neither create nor read requests
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a003', true);
  set local role authenticated;
  begin
    insert into public.format_proposal_requests (tournament_id) values ('00000000-0000-0000-0000-00000000b001');
    raise exception 'FAIL T9e: a team manager requested proposals';
  exception when insufficient_privilege then null;
  end;
  select count(*) into n from public.format_proposal_requests;
  if n <> 0 then raise exception 'FAIL T9f: a team manager reads requests (%)', n; end if;
  reset role;

  -- another organizer does not see them and cannot spoof the requester or the status
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a004', true);
  set local role authenticated;
  select count(*) into n from public.format_proposal_requests;
  if n <> 0 then raise exception 'FAIL T9g: foreign organizer reads requests (%)', n; end if;
  begin
    insert into public.format_proposal_requests (tournament_id, requested_by) values ('00000000-0000-0000-0000-00000000b002', '00000000-0000-0000-0000-00000000a002');
    raise exception 'FAIL T9h: requester spoofed';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.format_proposal_requests (tournament_id, status) values ('00000000-0000-0000-0000-00000000b002', 'done');
    raise exception 'FAIL T9i: pre-filled status accepted';
  exception when insufficient_privilege then null;
  end;
  insert into public.format_proposal_requests (tournament_id) values ('00000000-0000-0000-0000-00000000b002');
  reset role;

  -- anonymous visitors have no access at all
  set local role anon;
  begin
    perform 1 from public.format_proposal_requests;
    raise exception 'FAIL T9j: anon reads requests';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- the platform admin has no quota
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  for n in 1 .. 8 loop
    insert into public.format_proposal_requests (tournament_id) values ('00000000-0000-0000-0000-00000000b001');
  end loop;
  reset role;

  -- deleting a tournament removes its requests
  delete from public.tournaments where id = '00000000-0000-0000-0000-00000000b003';
end $$;
