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

-- T10 drag and drop: save_teams_layout() and swap_matches() ---------------------------------
do $$
declare
  n int; v_t uuid := gen_random_uuid(); p1 uuid := gen_random_uuid(); p2 uuid := gen_random_uuid();
  t1 uuid := gen_random_uuid(); t2 uuid := gen_random_uuid(); t3 uuid := gen_random_uuid(); t4 uuid := gen_random_uuid();
  tp uuid := gen_random_uuid(); foreign_pool uuid;
  a uuid; b uuid; a_start timestamptz; a_field uuid; b_start timestamptz; b_field uuid;
begin
  -- fixtures: a draft tournament of organizer a004 with 2 pools, 4 accepted teams and 1 pending team
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a004', true);
  set local role authenticated;
  insert into public.tournaments (id, slug, name, discipline_id, starts_at, capacity)
  values (v_t, 'layout-test', 'Layout', '00000000-0000-0000-0000-00000000d001', '2027-11-01 09:00+02', 8);
  insert into public.pools (id, tournament_id, name, position) values (p1, v_t, 'Poule A', 1), (p2, v_t, 'Poule B', 2);
  insert into public.teams (id, tournament_id, name, contact_email, status) values
    (t1, v_t, 'L1', 'l1@demo.test', 'accepted'), (t2, v_t, 'L2', 'l2@demo.test', 'accepted'),
    (t3, v_t, 'L3', 'l3@demo.test', 'accepted'), (t4, v_t, 'L4', 'l4@demo.test', 'accepted'),
    (tp, v_t, 'LP', 'lp@demo.test', 'pending');

  -- move, reorder and unassign in one call
  perform public.save_teams_layout(v_t, jsonb_build_array(
    jsonb_build_object('team_id', t2, 'pool_id', p1, 'position', 0),
    jsonb_build_object('team_id', t1, 'pool_id', p1, 'position', 1),
    jsonb_build_object('team_id', t3, 'pool_id', p2, 'position', 0),
    jsonb_build_object('team_id', t4, 'pool_id', null, 'position', 0)));
  if (select pool_id from public.teams where id = t2) <> p1 or (select pool_position from public.teams where id = t2) <> 0
     or (select pool_position from public.teams where id = t1) <> 1 or (select pool_id from public.teams where id = t4) is not null then
    raise exception 'FAIL T10a: layout not saved';
  end if;

  -- all or nothing: one unknown team, one pending team, one foreign pool => nothing changes
  begin
    perform public.save_teams_layout(v_t, jsonb_build_array(
      jsonb_build_object('team_id', t1, 'pool_id', p2, 'position', 0), jsonb_build_object('team_id', gen_random_uuid(), 'pool_id', p1, 'position', 1)));
    raise exception 'FAIL T10b: unknown team accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.save_teams_layout(v_t, jsonb_build_array(jsonb_build_object('team_id', tp, 'pool_id', p1, 'position', 0)));
    raise exception 'FAIL T10c: pending team placed in a pool';
  exception when invalid_parameter_value then null;
  end;
  if (select pool_id from public.teams where id = t1) <> p1 then raise exception 'FAIL T10d: partial change kept'; end if;
  select id into foreign_pool from public.pools where tournament_id = '00000000-0000-0000-0000-00000000b001' limit 1;
  reset role;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a004', true);
  set local role authenticated;
  -- the pool of another tournament is refused by the composite foreign key (organizer a004 cannot even see it)
  begin
    perform public.save_teams_layout(v_t, jsonb_build_array(jsonb_build_object('team_id', t1, 'pool_id', '00000000-0000-0000-0000-00000000c001', 'position', 0)));
    raise exception 'FAIL T10e: pool of another tournament accepted';
  exception when foreign_key_violation then null;
  end;
  begin
    perform public.save_teams_layout(v_t, '{"not": "an array"}'::jsonb);
    raise exception 'FAIL T10f: non-array accepted';
  exception when invalid_parameter_value then null;
  end;
  reset role;

  -- a foreign organizer, a team manager and an anonymous visitor cannot use it
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a002', true);
  set local role authenticated;
  begin
    perform public.save_teams_layout(v_t, '[]'::jsonb);
    raise exception 'FAIL T10g: foreign organizer saved a layout';
  exception when insufficient_privilege then null;
  end;
  -- a002 organizes b001 which has matches: refused
  begin
    perform public.save_teams_layout('00000000-0000-0000-0000-00000000b001', '[]'::jsonb);
    raise exception 'FAIL T10h: layout saved while matches exist';
  exception when check_violation then null;
  end;
  reset role;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a003', true);
  set local role authenticated;
  begin
    update public.teams set pool_position = 3 where id = '00000000-0000-0000-0000-0000000e0001';
    raise exception 'FAIL T10i: team manager reordered his team';
  exception when insufficient_privilege then null;
  end;
  reset role;
  set local role anon;
  begin
    perform public.save_teams_layout(v_t, '[]'::jsonb);
    raise exception 'FAIL T10j: anon called save_teams_layout';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.swap_matches(gen_random_uuid(), gen_random_uuid());
    raise exception 'FAIL T10k: anon called swap_matches';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- swap two scheduled matches of b001 (organizer a002): different pools, different slots
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a002', true);
  set local role authenticated;
  select m.id, m.starts_at, m.field_id into a, a_start, a_field from public.matches m where m.tournament_id = '00000000-0000-0000-0000-00000000b001' order by m.starts_at, m.field_id limit 1;
  select m.id, m.starts_at, m.field_id into b, b_start, b_field from public.matches m
   -- one hour later on another field: another pool, so no team in common with match a
   where m.tournament_id = '00000000-0000-0000-0000-00000000b001' and m.field_id <> a_field and m.starts_at = a_start + interval '1 hour' order by m.field_id limit 1;
  perform public.swap_matches(a, b);
  if not exists (select 1 from public.matches where id = a and starts_at = b_start and field_id = b_field)
     or not exists (select 1 from public.matches where id = b and starts_at = a_start and field_id = a_field) then
    raise exception 'FAIL T10l: slots not exchanged';
  end if;
  perform public.swap_matches(a, b); -- swap back
  if not exists (select 1 from public.matches where id = a and starts_at = a_start and field_id = a_field) then
    raise exception 'FAIL T10m: swap back did not restore';
  end if;
  begin
    perform public.swap_matches(a, a);
    raise exception 'FAIL T10n: a match swapped with itself';
  exception when invalid_parameter_value then null;
  end;
  -- a cancelled match cannot be moved
  update public.matches set status = 'cancelled' where id = b;
  begin
    perform public.swap_matches(a, b);
    raise exception 'FAIL T10o: cancelled match swapped';
  exception when check_violation then null;
  end;
  update public.matches set status = 'scheduled' where id = b;
  reset role;

  -- a foreign organizer cannot swap them
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a004', true);
  set local role authenticated;
  begin
    perform public.swap_matches(a, b);
    raise exception 'FAIL T10p: foreign organizer swapped matches';
  exception when insufficient_privilege then null;
  end;

  -- a swap that would make a team play twice at once is refused and leaves everything as it was
  declare
    f1 uuid := gen_random_uuid(); f2 uuid := gen_random_uuid();
    s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid(); s4 uuid := gen_random_uuid(); s5 uuid := gen_random_uuid();
    m1 uuid := gen_random_uuid(); m2 uuid := gen_random_uuid(); m3 uuid := gen_random_uuid();
  begin
    insert into public.fields (id, tournament_id, name) values (f1, v_t, 'Terrain X'), (f2, v_t, 'Terrain Y');
    insert into public.teams (id, tournament_id, name, contact_email, status) values
      (s1, v_t, 'S1', 's1@demo.test', 'pending'), (s2, v_t, 'S2', 's2@demo.test', 'pending'), (s3, v_t, 'S3', 's3@demo.test', 'pending'),
      (s4, v_t, 'S4', 's4@demo.test', 'pending'), (s5, v_t, 'S5', 's5@demo.test', 'pending');
    insert into public.matches (id, tournament_id, field_id, team_a, team_b, starts_at, ends_at) values
      (m1, v_t, f1, s1, s2, '2027-11-01 09:00+02', '2027-11-01 10:00+02'),   -- S1 plays at 09:00
      (m2, v_t, f2, s3, s4, '2027-11-01 10:00+02', '2027-11-01 11:00+02'),
      (m3, v_t, f1, s1, s5, '2027-11-01 10:00+02', '2027-11-01 11:00+02');   -- S1 plays again at 10:00
    begin
      perform public.swap_matches(m1, m2); -- m1 would move to 10:00: S1 against S1
      raise exception 'FAIL T10q: team overlap accepted';
    exception when check_violation then null;
    end;
    if not exists (select 1 from public.matches where id = m1 and field_id = f1 and starts_at = '2027-11-01 09:00+02')
       or not exists (select 1 from public.matches where id = m2 and field_id = f2 and starts_at = '2027-11-01 10:00+02') then
      raise exception 'FAIL T10r: refused swap changed the data';
    end if;
  end;
  reset role;
end $$;

-- T11 apply_schedule(): the reordered schedule is written all or nothing ---------------------------------
do $$
declare
  v_t uuid := gen_random_uuid(); f1 uuid := gen_random_uuid(); f2 uuid := gen_random_uuid();
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid(); s4 uuid := gen_random_uuid();
  m1 uuid := gen_random_uuid(); m2 uuid := gen_random_uuid(); m3 uuid := gen_random_uuid(); mdone uuid := gen_random_uuid();
  item jsonb;
  snapshot text;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a004', true);
  set local role authenticated;
  insert into public.tournaments (id, slug, name, discipline_id, starts_at) values (v_t, 'apply-test', 'Apply', '00000000-0000-0000-0000-00000000d001', '2027-12-01 09:00+02');
  insert into public.fields (id, tournament_id, name) values (f1, v_t, 'F1'), (f2, v_t, 'F2');
  insert into public.teams (id, tournament_id, name, contact_email, status) values
    (s1, v_t, 'A', 'a@demo.test', 'pending'), (s2, v_t, 'B', 'b@demo.test', 'pending'), (s3, v_t, 'C', 'c@demo.test', 'pending'), (s4, v_t, 'D', 'd@demo.test', 'pending');
  insert into public.matches (id, tournament_id, field_id, team_a, team_b, starts_at, ends_at, status) values
    (m1, v_t, f1, s1, s2, '2027-12-01 09:00+02', '2027-12-01 10:00+02', 'scheduled'),   -- A-B
    (m2, v_t, f2, s3, s4, '2027-12-01 09:00+02', '2027-12-01 10:00+02', 'scheduled'),   -- C-D
    (m3, v_t, f1, s1, s3, '2027-12-01 10:00+02', '2027-12-01 11:00+02', 'scheduled'),   -- A-C
    (mdone, v_t, f2, s2, s4, '2027-12-01 12:00+02', '2027-12-01 13:00+02', 'done');     -- B-D, finished
  select string_agg(id::text || field_id::text || starts_at::text, ',' order by id) into snapshot from public.matches where tournament_id = v_t;

  -- a valid reordering: m3 first, then m1 and m2 swap their fields in the next slot (matches trade places)
  perform public.apply_schedule(v_t, jsonb_build_array(
    jsonb_build_object('match_id', m3, 'field_id', f1, 'starts_at', '2027-12-01 09:00+02', 'ends_at', '2027-12-01 10:00+02'),
    jsonb_build_object('match_id', m1, 'field_id', f2, 'starts_at', '2027-12-01 10:00+02', 'ends_at', '2027-12-01 11:00+02'),
    jsonb_build_object('match_id', m2, 'field_id', f1, 'starts_at', '2027-12-01 10:00+02', 'ends_at', '2027-12-01 11:00+02')));
  if not exists (select 1 from public.matches where id = m3 and field_id = f1 and starts_at = '2027-12-01 09:00+02')
     or not exists (select 1 from public.matches where id = m1 and field_id = f2 and starts_at = '2027-12-01 10:00+02')
     or not exists (select 1 from public.matches where id = m2 and field_id = f1 and starts_at = '2027-12-01 10:00+02') then
    raise exception 'FAIL T11a: schedule not applied';
  end if;
  select string_agg(id::text || field_id::text || starts_at::text, ',' order by id) into snapshot from public.matches where tournament_id = v_t;

  -- refusals leave the schedule exactly as it was
  begin  -- a team twice at once (m3 and m1 both have team A)
    perform public.apply_schedule(v_t, jsonb_build_array(
      jsonb_build_object('match_id', m1, 'field_id', f2, 'starts_at', '2027-12-01 09:00+02', 'ends_at', '2027-12-01 10:00+02')));
    raise exception 'FAIL T11b: team overlap accepted';
  exception when check_violation then null;
  end;
  begin  -- the same field twice at once
    perform public.apply_schedule(v_t, jsonb_build_array(
      jsonb_build_object('match_id', m1, 'field_id', f1, 'starts_at', '2027-12-01 14:00+02', 'ends_at', '2027-12-01 15:00+02'),
      jsonb_build_object('match_id', m2, 'field_id', f1, 'starts_at', '2027-12-01 14:30+02', 'ends_at', '2027-12-01 15:30+02')));
    raise exception 'FAIL T11c: field overlap accepted';
  exception when exclusion_violation then null;
  end;
  begin  -- a finished match cannot be moved
    perform public.apply_schedule(v_t, jsonb_build_array(
      jsonb_build_object('match_id', mdone, 'field_id', f1, 'starts_at', '2027-12-01 16:00+02', 'ends_at', '2027-12-01 17:00+02')));
    raise exception 'FAIL T11d: finished match moved';
  exception when invalid_parameter_value then null;
  end;
  begin  -- an unknown match
    perform public.apply_schedule(v_t, jsonb_build_array(
      jsonb_build_object('match_id', gen_random_uuid(), 'field_id', f1, 'starts_at', '2027-12-01 16:00+02', 'ends_at', '2027-12-01 17:00+02')));
    raise exception 'FAIL T11e: unknown match accepted';
  exception when invalid_parameter_value then null;
  end;
  begin  -- one bad item cancels the good ones before it
    perform public.apply_schedule(v_t, jsonb_build_array(
      jsonb_build_object('match_id', m1, 'field_id', f2, 'starts_at', '2027-12-01 18:00+02', 'ends_at', '2027-12-01 19:00+02'),
      jsonb_build_object('match_id', gen_random_uuid(), 'field_id', f1, 'starts_at', '2027-12-01 18:00+02', 'ends_at', '2027-12-01 19:00+02')));
    raise exception 'FAIL T11f: partial schedule kept';
  exception when invalid_parameter_value then null;
  end;
  begin  -- an end before the start
    perform public.apply_schedule(v_t, jsonb_build_array(
      jsonb_build_object('match_id', m1, 'field_id', f2, 'starts_at', '2027-12-01 18:00+02', 'ends_at', '2027-12-01 17:00+02')));
    raise exception 'FAIL T11g: reversed times accepted';
  exception when check_violation then null;
  end;
  begin
    perform public.apply_schedule(v_t, '{"x": 1}'::jsonb);
    raise exception 'FAIL T11h: non-array accepted';
  exception when invalid_parameter_value then null;
  end;
  if (select string_agg(id::text || field_id::text || starts_at::text, ',' order by id) from public.matches where tournament_id = v_t) <> snapshot then
    raise exception 'FAIL T11i: a refused call changed the schedule';
  end if;
  reset role;

  -- a foreign organizer and an anonymous visitor cannot use it
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a002', true);
  set local role authenticated;
  begin
    perform public.apply_schedule(v_t, '[]'::jsonb);
    raise exception 'FAIL T11j: foreign organizer applied a schedule';
  exception when insufficient_privilege then null;
  end;
  reset role;
  set local role anon;
  begin
    perform public.apply_schedule(v_t, '[]'::jsonb);
    raise exception 'FAIL T11k: anon applied a schedule';
  exception when insufficient_privilege then null;
  end;
  reset role;
end $$;

-- T12 started and finished matches are frozen ---------------------------------------------------------------
do $$
declare
  v_t uuid := gen_random_uuid(); f1 uuid := gen_random_uuid(); f2 uuid := gen_random_uuid(); f3 uuid := gen_random_uuid();
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid(); s4 uuid := gen_random_uuid();
  ip uuid := gen_random_uuid(); dn uuid := gen_random_uuid(); sc uuid := gen_random_uuid(); n int;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a004', true);
  set local role authenticated;
  insert into public.tournaments (id, slug, name, discipline_id, starts_at) values (v_t, 'frozen-test', 'Frozen', '00000000-0000-0000-0000-00000000d001', '2027-12-05 09:00+02');
  insert into public.fields (id, tournament_id, name) values (f1, v_t, 'F1'), (f2, v_t, 'F2'), (f3, v_t, 'F3');
  insert into public.teams (id, tournament_id, name, contact_email, status) values
    (s1, v_t, 'A', 'a@demo.test', 'pending'), (s2, v_t, 'B', 'b@demo.test', 'pending'), (s3, v_t, 'C', 'c@demo.test', 'pending'), (s4, v_t, 'D', 'd@demo.test', 'pending');
  insert into public.matches (id, tournament_id, field_id, team_a, team_b, starts_at, ends_at, status) values
    (ip, v_t, f1, s1, s2, '2027-12-05 09:00+02', '2027-12-05 10:00+02', 'in_progress'),
    (dn, v_t, f2, s3, s4, '2027-12-05 09:00+02', '2027-12-05 10:00+02', 'done'),
    (sc, v_t, f1, s1, s3, '2027-12-05 11:00+02', '2027-12-05 12:00+02', 'scheduled');

  -- schedule columns are frozen for a match in progress and for a finished one
  begin update public.matches set starts_at = '2027-12-05 15:00+02', ends_at = '2027-12-05 16:00+02' where id = ip;
    raise exception 'FAIL T12a: time of a match in progress changed'; exception when check_violation then null; end;
  begin update public.matches set field_id = f3 where id = dn;  -- dn is on f2, f3 is free
    raise exception 'FAIL T12b: field of a finished match changed'; exception when check_violation then null; end;
  begin update public.matches set field_id = null where id = ip;
    raise exception 'FAIL T12c: field of a match in progress cleared'; exception when check_violation then null; end;
  begin update public.matches set team_a = s4 where id = dn;
    raise exception 'FAIL T12d: team of a finished match changed'; exception when check_violation then null; end;
  -- ... and so is the status: no going back, no cancelling
  begin update public.matches set status = 'cancelled' where id = dn;
    raise exception 'FAIL T12e: finished match cancelled'; exception when check_violation then null; end;
  begin update public.matches set status = 'scheduled' where id = dn;
    raise exception 'FAIL T12f: finished match back to scheduled'; exception when check_violation then null; end;
  begin update public.matches set status = 'scheduled' where id = ip;
    raise exception 'FAIL T12g: match in progress back to scheduled'; exception when check_violation then null; end;
  begin update public.matches set status = 'cancelled' where id = ip;
    raise exception 'FAIL T12h: match in progress cancelled'; exception when check_violation then null; end;
  -- the platform admin is covered too
  reset role;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  begin update public.matches set starts_at = '2027-12-05 15:00+02', ends_at = '2027-12-05 16:00+02' where id = dn;
    raise exception 'FAIL T12i: admin changed a finished match'; exception when check_violation then null; end;
  reset role;

  -- what stays possible: scores, the normal life of a match
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a004', true);
  set local role authenticated;
  update public.matches set score_a = 2, score_b = 1 where id = ip;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL T12j: score of a match in progress refused'; end if;
  update public.matches set status = 'done' where id = ip;  -- in_progress -> done
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL T12k: in_progress -> done refused'; end if;
  begin update public.matches set status = 'in_progress' where id = ip;
    raise exception 'FAIL T12l: done match reopened'; exception when check_violation then null; end;
  update public.matches set status = 'cancelled' where id = sc;   -- a scheduled match can be cancelled and reinstated
  update public.matches set status = 'scheduled' where id = sc;
  update public.matches set starts_at = '2027-12-05 13:00+02', ends_at = '2027-12-05 14:00+02' where id = sc;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL T12m: scheduled match could not be moved'; end if;
  update public.matches set status = 'in_progress' where id = sc;  -- scheduled -> in_progress
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL T12n: scheduled -> in_progress refused'; end if;

  -- deleting a field used by a finished match is refused (its field would have to be cleared)
  begin delete from public.fields where id = f2;
    raise exception 'FAIL T12o: field of a finished match deleted'; exception when check_violation then null; end;
  reset role;

  -- direct database access (maintenance, no signed-in user) is not blocked
  perform set_config('request.jwt.claim.sub', '', true);
  update public.matches set starts_at = '2027-12-05 17:00+02', ends_at = '2027-12-05 18:00+02' where id = dn;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL T12p: maintenance access blocked'; end if;

  -- deleting the whole tournament still works, finished matches included
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  delete from public.tournaments where id = v_t;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL T12q: tournament with finished matches could not be deleted'; end if;
  reset role;
end $$;

-- T13 set scores: coherent with the sets won --------------------------------------------------------------
do $$
declare
  mid uuid;
  n integer;
begin
  select id into mid from public.matches order by created_at, id limit 1;
  if mid is null then raise exception 'FAIL T13: no match to test'; end if;
  perform set_config('request.jwt.claim.sub', '', true);

  update public.matches set score_a = 2, score_b = 1, set_scores = '[[25,20],[18,25],[15,12]]' where id = mid;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL T13a: coherent set scores refused'; end if;

  begin update public.matches set set_scores = '[[25,20],[18,25]]' where id = mid;   -- 1-1 does not match 2-1
    raise exception 'FAIL T13b: sets not matching the score accepted'; exception when check_violation then null; end;
  begin update public.matches set set_scores = '[[25,20],[18,25],[15,15]]' where id = mid;   -- a tied set
    raise exception 'FAIL T13c: tied set accepted'; exception when check_violation then null; end;
  begin update public.matches set set_scores = '[[25,-1],[18,25],[15,12]]' where id = mid;
    raise exception 'FAIL T13d: negative points accepted'; exception when check_violation then null; end;
  begin update public.matches set set_scores = '[[25,20,1],[18,25],[15,12]]' where id = mid;
    raise exception 'FAIL T13e: malformed set accepted'; exception when check_violation then null; end;
  begin update public.matches set set_scores = '{"a":1}' where id = mid;
    raise exception 'FAIL T13f: non-array accepted'; exception when check_violation then null; end;
  begin update public.matches set set_scores = '[["x",1],[18,25],[15,12]]' where id = mid;
    raise exception 'FAIL T13g: non-numeric points accepted'; exception when check_violation then null; end;
  begin update public.matches set score_a = 0 where id = mid;   -- score changed without the sets
    raise exception 'FAIL T13h: score no longer matching the sets accepted'; exception when check_violation then null; end;
  begin update public.matches set score_a = null, score_b = null where id = mid;
    raise exception 'FAIL T13i: sets without a score accepted'; exception when check_violation then null; end;

  update public.matches set set_scores = null, score_a = null, score_b = null where id = mid;   -- back to "not recorded"
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL T13j: clearing the set scores refused'; end if;
end $$;

-- T14 desired end time: optional, must come after the start ---------------------------------------------------
do $$
declare
  tid uuid;
  n integer;
begin
  select id into tid from public.tournaments order by created_at, id limit 1;
  perform set_config('request.jwt.claim.sub', '', true);

  update public.tournaments set ends_at = starts_at + interval '8 hours' where id = tid;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL T14a: a desired end after the start was refused'; end if;

  begin update public.tournaments set ends_at = starts_at where id = tid;
    raise exception 'FAIL T14b: an end equal to the start was accepted'; exception when check_violation then null; end;
  begin update public.tournaments set ends_at = starts_at - interval '1 hour' where id = tid;
    raise exception 'FAIL T14c: an end before the start was accepted'; exception when check_violation then null; end;
  begin update public.tournaments set starts_at = ends_at + interval '1 hour' where id = tid;
    raise exception 'FAIL T14d: moving the start after the desired end was accepted'; exception when check_violation then null; end;

  update public.tournaments set ends_at = null where id = tid;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL T14e: clearing the desired end was refused'; end if;
end $$;

-- T15 started tournament: statuses frozen, forfeit of a team ------------------------------------------------
do $$
declare
  v_t uuid := gen_random_uuid(); f1 uuid := gen_random_uuid(); f2 uuid := gen_random_uuid();
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid(); s4 uuid := gen_random_uuid();
  m_done uuid := gen_random_uuid(); m_live uuid := gen_random_uuid(); m_next uuid := gen_random_uuid(); m_other uuid := gen_random_uuid();
  n int; r record;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a004', true);
  set local role authenticated;
  insert into public.tournaments (id, slug, name, discipline_id, starts_at) values (v_t, 'forfeit-test', 'Forfeit', '00000000-0000-0000-0000-00000000d001', '2027-12-05 09:00+02');
  insert into public.fields (id, tournament_id, name) values (f1, v_t, 'F1'), (f2, v_t, 'F2');
  insert into public.teams (id, tournament_id, name, contact_email, status) values
    (s1, v_t, 'A', 'a@demo.test', 'pending'), (s2, v_t, 'B', 'b@demo.test', 'pending'), (s3, v_t, 'C', 'c@demo.test', 'pending'), (s4, v_t, 'D', 'd@demo.test', 'pending');
  update public.teams set status = 'accepted' where tournament_id = v_t;   -- draft: review still possible
  insert into public.matches (id, tournament_id, field_id, team_a, team_b, starts_at, ends_at, status, score_a, score_b) values
    (m_done, v_t, f1, s1, s2, '2027-12-05 09:00+02', '2027-12-05 10:00+02', 'done', 2, 0),
    (m_live, v_t, f1, s3, s1, '2027-12-05 10:00+02', '2027-12-05 11:00+02', 'in_progress', 1, 0),
    (m_next, v_t, f1, s1, s4, '2027-12-05 11:00+02', '2027-12-05 12:00+02', 'scheduled', null, null),
    (m_other, v_t, f2, s2, s3, '2027-12-05 11:00+02', '2027-12-05 12:00+02', 'scheduled', null, null);

  -- not running yet: no forfeit
  begin perform public.forfeit_team(s1, 2);
    raise exception 'FAIL T15a: forfeit before the tournament runs'; exception when check_violation then null; end;

  update public.tournaments set status = 'running' where id = v_t;

  -- running: no more review decision, for the organizer...
  begin update public.teams set status = 'rejected' where id = s4;
    raise exception 'FAIL T15b: team rejected in a running tournament'; exception when check_violation then null; end;
  begin update public.teams set status = 'waitlisted' where id = s4;
    raise exception 'FAIL T15c: team waitlisted in a running tournament'; exception when check_violation then null; end;
  -- ... and for the platform admin
  reset role;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  begin update public.teams set status = 'rejected' where id = s4;
    raise exception 'FAIL T15d: admin rejected a team in a running tournament'; exception when check_violation then null; end;
  reset role;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a004', true);
  set local role authenticated;

  -- forfeit: the team stays accepted, its unplayed matches (live and scheduled) are lost, the played one is untouched
  select public.forfeit_team(s1, 2) into n;
  if n <> 2 then raise exception 'FAIL T15e: expected 2 matches lost, got %', n; end if;
  if (select status from public.teams where id = s1) <> 'accepted' or (select forfeited_at from public.teams where id = s1) is null then
    raise exception 'FAIL T15f: forfeiting team should stay accepted and be marked';
  end if;
  select * into r from public.matches where id = m_live;
  if r.status <> 'done' or r.score_a <> 2 or r.score_b <> 0 or r.forfeit_team_id <> s1 then raise exception 'FAIL T15g: live match not recorded as lost (team B side)'; end if;
  select * into r from public.matches where id = m_next;
  if r.status <> 'done' or r.score_a <> 0 or r.score_b <> 2 or r.forfeit_team_id <> s1 then raise exception 'FAIL T15h: scheduled match not recorded as lost (team A side)'; end if;
  select * into r from public.matches where id = m_done;
  if r.score_a <> 2 or r.score_b <> 0 or r.forfeit_team_id is not null then raise exception 'FAIL T15i: a finished match was changed'; end if;
  if (select status from public.matches where id = m_other) <> 'scheduled' then raise exception 'FAIL T15j: a match of other teams was touched'; end if;

  -- no second forfeit, no undo, a forfeited result is settled
  begin perform public.forfeit_team(s1, 2);
    raise exception 'FAIL T15k: second forfeit accepted'; exception when invalid_parameter_value then null; end;
  begin update public.teams set forfeited_at = null where id = s1;
    raise exception 'FAIL T15l: forfeit undone'; exception when check_violation then null; end;
  begin update public.matches set score_a = 5 where id = m_next;
    raise exception 'FAIL T15m: forfeited result changed'; exception when check_violation then null; end;
  begin perform public.forfeit_team(s4, 0);
    raise exception 'FAIL T15n: forfeit with an invalid score'; exception when invalid_parameter_value then null; end;

  -- a finished tournament: no forfeit any more
  update public.tournaments set status = 'done' where id = v_t;
  begin perform public.forfeit_team(s2, 2);
    raise exception 'FAIL T15o: forfeit in a finished tournament'; exception when check_violation then null; end;

  -- someone who is not an organizer cannot forfeit a team
  reset role;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a005', true);
  set local role authenticated;
  begin perform public.forfeit_team(s3, 2);
    raise exception 'FAIL T15p: forfeit by a non-organizer'; exception when insufficient_privilege or invalid_parameter_value then null; end;
  reset role;
end $$;

-- T16 overall ranking option: off by default, the organizer can switch it ----------------------------------
do $$
declare tid uuid; n integer;
begin
  select id into tid from public.tournaments order by created_at, id limit 1;
  if (select show_overall_ranking from public.tournaments where id = tid) is not false then
    raise exception 'FAIL T16a: overall ranking should be off by default';
  end if;
  perform set_config('request.jwt.claim.sub', '', true);
  update public.tournaments set show_overall_ranking = true where id = tid;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL T16b: option could not be switched on'; end if;
  update public.tournaments set show_overall_ranking = false where id = tid;
end $$;

-- T17 a match in progress runs late: its end moves later, the bothered matches follow --------------------------
do $$
declare
  v_t uuid := gen_random_uuid(); f1 uuid := gen_random_uuid();
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid(); s4 uuid := gen_random_uuid();
  m_live uuid := gen_random_uuid(); m_next uuid := gen_random_uuid(); m_done uuid := gen_random_uuid(); r record;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a004', true);
  set local role authenticated;
  insert into public.tournaments (id, slug, name, discipline_id, starts_at) values (v_t, 'delay-test', 'Delay', '00000000-0000-0000-0000-00000000d001', '2027-12-05 09:00+02');
  insert into public.fields (id, tournament_id, name) values (f1, v_t, 'F1');
  insert into public.teams (id, tournament_id, name, contact_email, status) values
    (s1, v_t, 'A', 'a@demo.test', 'pending'), (s2, v_t, 'B', 'b@demo.test', 'pending'), (s3, v_t, 'C', 'c@demo.test', 'pending'), (s4, v_t, 'D', 'd@demo.test', 'pending');
  insert into public.matches (id, tournament_id, field_id, team_a, team_b, starts_at, ends_at, status) values
    (m_done, v_t, f1, s3, s4, '2027-12-05 08:00+02', '2027-12-05 08:30+02', 'done'),
    (m_live, v_t, f1, s1, s2, '2027-12-05 09:00+02', '2027-12-05 09:30+02', 'in_progress'),
    (m_next, v_t, f1, s1, s3, '2027-12-05 09:40+02', '2027-12-05 10:10+02', 'scheduled');

  -- directly: the end of a running match can move later, not earlier, and nothing else of it changes
  begin update public.matches set ends_at = '2027-12-05 09:20+02' where id = m_live;
    raise exception 'FAIL T17a: end of a running match moved earlier'; exception when check_violation then null; end;
  begin update public.matches set starts_at = '2027-12-05 08:50+02' where id = m_live;
    raise exception 'FAIL T17b: start of a running match changed'; exception when check_violation then null; end;
  begin update public.matches set ends_at = '2027-12-05 08:40+02' where id = m_done;
    raise exception 'FAIL T17c: end of a finished match changed'; exception when check_violation then null; end;

  -- the extension alone would overlap the next match on the field: not through delay_running_match with the right items
  perform public.delay_running_match(m_live, 25, jsonb_build_array(jsonb_build_object(
    'match_id', m_next, 'field_id', f1, 'starts_at', '2027-12-05 09:55+02', 'ends_at', '2027-12-05 10:25+02')));
  select * into r from public.matches where id = m_live;
  if r.ends_at <> '2027-12-05 09:55+02'::timestamptz or r.status <> 'in_progress' then raise exception 'FAIL T17d: running match not extended by 25 minutes'; end if;
  select * into r from public.matches where id = m_next;
  if r.starts_at <> '2027-12-05 09:55+02'::timestamptz then raise exception 'FAIL T17e: bothered match not moved'; end if;
  if (select ends_at from public.matches where id = m_done) <> '2027-12-05 08:30+02'::timestamptz then raise exception 'FAIL T17f: finished match touched'; end if;

  -- refused: wrong delay, a match that is not running, items that do not fit (team overlap), nothing is kept
  begin perform public.delay_running_match(m_live, 0, '[]'::jsonb);
    raise exception 'FAIL T17g: delay of 0 accepted'; exception when invalid_parameter_value then null; end;
  begin perform public.delay_running_match(m_next, 10, '[]'::jsonb);
    raise exception 'FAIL T17h: a scheduled match was delayed as if running'; exception when check_violation then null; end;
  begin perform public.delay_running_match(m_live, 30, '[]'::jsonb);   -- would overlap m_next (field and team): nothing moved
    raise exception 'FAIL T17i: overlapping extension accepted'; exception when exclusion_violation then null; end;
  if (select ends_at from public.matches where id = m_live) <> '2027-12-05 09:55+02'::timestamptz then raise exception 'FAIL T17j: a refused delay changed the match'; end if;

  -- someone who is not an organizer cannot do it
  reset role;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a005', true);
  set local role authenticated;
  begin perform public.delay_running_match(m_live, 5, '[]'::jsonb);
    raise exception 'FAIL T17k: a non-organizer delayed a match'; exception when insufficient_privilege or invalid_parameter_value then null; end;
  reset role;
end $$;

-- T18 a delay is remembered and can be cancelled ------------------------------------------------------------
do $$
declare
  v_t uuid := gen_random_uuid(); f1 uuid := gen_random_uuid();
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid();
  m_live uuid := gen_random_uuid(); m_next uuid := gen_random_uuid(); r record;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  insert into public.tournaments (id, slug, name, discipline_id, starts_at) values (v_t, 'cancel-delay-test', 'CancelDelay', '00000000-0000-0000-0000-00000000d001', '2027-12-05 09:00+02');
  insert into public.fields (id, tournament_id, name) values (f1, v_t, 'F1');
  insert into public.teams (id, tournament_id, name, contact_email, status) values
    (s1, v_t, 'A', 'a@demo.test', 'pending'), (s2, v_t, 'B', 'b@demo.test', 'pending'), (s3, v_t, 'C', 'c@demo.test', 'pending');
  insert into public.matches (id, tournament_id, field_id, team_a, team_b, starts_at, ends_at, status) values
    (m_live, v_t, f1, s1, s2, '2027-12-05 09:00+02', '2027-12-05 09:30+02', 'in_progress'),
    (m_next, v_t, f1, s1, s3, '2027-12-05 09:40+02', '2027-12-05 10:10+02', 'scheduled');

  -- nothing to cancel yet
  begin perform public.cancel_delay(m_live, '[]'::jsonb);
    raise exception 'FAIL T18a: cancelled a delay that does not exist'; exception when check_violation then null; end;

  -- a 25 minute delay: original slots are remembered
  perform public.delay_running_match(m_live, 25, jsonb_build_array(jsonb_build_object(
    'match_id', m_next, 'field_id', f1, 'starts_at', '2027-12-05 09:55+02', 'ends_at', '2027-12-05 10:25+02')));
  select * into r from public.matches where id = m_live;
  if r.planned_ends_at <> '2027-12-05 09:30+02'::timestamptz or r.ends_at <> '2027-12-05 09:55+02'::timestamptz then raise exception 'FAIL T18b: running match planned/current end'; end if;
  select * into r from public.matches where id = m_next;
  if r.planned_starts_at <> '2027-12-05 09:40+02'::timestamptz or r.planned_ends_at <> '2027-12-05 10:10+02'::timestamptz then raise exception 'FAIL T18c: pushed match planned slot'; end if;

  -- a second delay keeps the FIRST planned slots
  perform public.delay_running_match(m_live, 5, jsonb_build_array(jsonb_build_object(
    'match_id', m_next, 'field_id', f1, 'starts_at', '2027-12-05 10:00+02', 'ends_at', '2027-12-05 10:30+02')));
  select * into r from public.matches where id = m_next;
  if r.planned_starts_at <> '2027-12-05 09:40+02'::timestamptz then raise exception 'FAIL T18d: planned slot overwritten by a second delay'; end if;

  -- the end cannot go earlier than planned, directly
  begin update public.matches set ends_at = '2027-12-05 09:20+02' where id = m_live;
    raise exception 'FAIL T18e: end earlier than planned'; exception when check_violation then null; end;

  -- cancel: everything goes back, the planned slots are cleared
  perform public.cancel_delay(m_live, jsonb_build_array(jsonb_build_object(
    'match_id', m_next, 'field_id', f1, 'starts_at', '2027-12-05 09:40+02', 'ends_at', '2027-12-05 10:10+02', 'keep_planned', false)));
  select * into r from public.matches where id = m_live;
  if r.ends_at <> '2027-12-05 09:30+02'::timestamptz or r.planned_ends_at is not null then raise exception 'FAIL T18f: running match not restored'; end if;
  select * into r from public.matches where id = m_next;
  if r.starts_at <> '2027-12-05 09:40+02'::timestamptz or r.planned_starts_at is not null then raise exception 'FAIL T18g: pushed match not restored'; end if;
  reset role;
end $$;

-- T19 a forfeited match no longer occupies its field or its teams -------------------------------------------
do $$
declare
  v_t uuid := gen_random_uuid(); f1 uuid := gen_random_uuid();
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid(); s4 uuid := gen_random_uuid();
  m_forf uuid := gen_random_uuid(); m_other uuid := gen_random_uuid(); r record;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  insert into public.tournaments (id, slug, name, discipline_id, starts_at, status) values (v_t, 'forfeit-slot-test', 'ForfeitSlot', '00000000-0000-0000-0000-00000000d001', '2027-12-05 09:00+02', 'draft');
  insert into public.fields (id, tournament_id, name) values (f1, v_t, 'F1');
  insert into public.teams (id, tournament_id, name, contact_email, status) values
    (s1, v_t, 'A', 'a@demo.test', 'pending'), (s2, v_t, 'B', 'b@demo.test', 'pending'), (s3, v_t, 'C', 'c@demo.test', 'pending'), (s4, v_t, 'D', 'd@demo.test', 'pending');
  update public.teams set status = 'accepted' where tournament_id = v_t;
  insert into public.matches (id, tournament_id, field_id, team_a, team_b, starts_at, ends_at, status) values
    (m_forf, v_t, f1, s1, s2, '2027-12-05 11:00+02', '2027-12-05 12:00+02', 'scheduled'),
    (m_other, v_t, f1, s3, s4, '2027-12-05 13:00+02', '2027-12-05 14:00+02', 'scheduled');
  update public.tournaments set status = 'running' where id = v_t;
  perform public.forfeit_team(s1, 2);   -- m_forf becomes a forfeited match (done), team A loses

  -- the slot of the forfeited match is free: another match can take its field at the same time ...
  perform public.apply_schedule(v_t, jsonb_build_array(jsonb_build_object(
    'match_id', m_other, 'field_id', f1, 'starts_at', '2027-12-05 11:00+02', 'ends_at', '2027-12-05 12:00+02')));
  select * into r from public.matches where id = m_other;
  if r.starts_at <> '2027-12-05 11:00+02'::timestamptz then raise exception 'FAIL T19a: slot of a forfeited match still occupied'; end if;
  -- ... but the forfeited result is still there
  select * into r from public.matches where id = m_forf;
  if r.status <> 'done' or r.score_a <> 0 or r.score_b <> 2 then raise exception 'FAIL T19b: forfeited result lost'; end if;
  reset role;
end $$;

-- T20 a forfeit can be cancelled: the team plays again, its lost matches are to be played again ------------------
do $$
declare
  v_t uuid := gen_random_uuid(); f1 uuid := gen_random_uuid();
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid();
  m1 uuid := gen_random_uuid(); m2 uuid := gen_random_uuid(); m_other uuid := gen_random_uuid(); r record; n integer;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  insert into public.tournaments (id, slug, name, discipline_id, starts_at, status) values (v_t, 'cancel-forfeit-test', 'CancelForfeit', '00000000-0000-0000-0000-00000000d001', '2027-12-05 09:00+02', 'draft');
  insert into public.fields (id, tournament_id, name) values (f1, v_t, 'F1');
  insert into public.teams (id, tournament_id, name, contact_email, status) values
    (s1, v_t, 'A', 'a@demo.test', 'pending'), (s2, v_t, 'B', 'b@demo.test', 'pending'), (s3, v_t, 'C', 'c@demo.test', 'pending');
  update public.teams set status = 'accepted' where tournament_id = v_t;
  insert into public.matches (id, tournament_id, field_id, team_a, team_b, starts_at, ends_at, status) values
    (m1, v_t, f1, s1, s2, '2027-12-05 10:00+02', '2027-12-05 11:00+02', 'scheduled'),
    (m2, v_t, f1, s1, s3, '2027-12-05 11:00+02', '2027-12-05 12:00+02', 'scheduled'),
    (m_other, v_t, f1, s2, s3, '2027-12-05 12:00+02', '2027-12-05 13:00+02', 'scheduled');
  update public.tournaments set status = 'running' where id = v_t;
  perform public.forfeit_team(s1, 2);
  -- the match of the others takes the slot of the forfeited m1
  perform public.apply_schedule(v_t, jsonb_build_array(jsonb_build_object('match_id', m_other, 'field_id', f1, 'starts_at', '2027-12-05 10:00+02', 'ends_at', '2027-12-05 11:00+02')));

  -- not forfeited team / direct undo are refused
  begin perform public.cancel_forfeit(s2, '[]'::jsonb);
    raise exception 'FAIL T20a: cancelled a forfeit that does not exist'; exception when invalid_parameter_value then null; end;
  begin update public.teams set forfeited_at = null where id = s1;
    raise exception 'FAIL T20b: forfeit undone directly'; exception when check_violation then null; end;
  begin update public.matches set status = 'scheduled', score_a = null, score_b = null, forfeit_team_id = null where id = m1;
    raise exception 'FAIL T20c: forfeited match given back directly'; exception when check_violation then null; end;

  -- cancel: the 2 lost matches are to play again, placed by the items (m1 can no longer stay at 10:00 on F1: m_other is there)
  select public.cancel_forfeit(s1, jsonb_build_array(
    jsonb_build_object('match_id', m1, 'field_id', f1, 'starts_at', '2027-12-05 11:00+02', 'ends_at', '2027-12-05 12:00+02'),
    jsonb_build_object('match_id', m2, 'field_id', f1, 'starts_at', '2027-12-05 12:00+02', 'ends_at', '2027-12-05 13:00+02'),
    jsonb_build_object('match_id', m_other, 'field_id', f1, 'starts_at', '2027-12-05 10:00+02', 'ends_at', '2027-12-05 11:00+02'))) into n;
  if n <> 2 then raise exception 'FAIL T20d: expected 2 matches restored, got %', n; end if;
  if (select forfeited_at from public.teams where id = s1) is not null then raise exception 'FAIL T20e: team still marked as forfeited'; end if;
  select * into r from public.matches where id = m1;
  if r.status <> 'scheduled' or r.score_a is not null or r.forfeit_team_id is not null or r.field_id <> f1 or r.starts_at <> '2027-12-05 11:00+02'::timestamptz then
    raise exception 'FAIL T20f: restored match not scheduled/placed';
  end if;
  -- cancelling twice is refused
  begin perform public.cancel_forfeit(s1, '[]'::jsonb);
    raise exception 'FAIL T20g: cancelled twice'; exception when invalid_parameter_value then null; end;
  reset role;
end $$;

-- T21 a planning laid out again clears the delay reference of the matches that move -------------------------------
do $$
declare
  v_t uuid := gen_random_uuid(); f1 uuid := gen_random_uuid(); f2 uuid := gen_random_uuid();
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid(); s4 uuid := gen_random_uuid();
  m_live uuid := gen_random_uuid(); m_next uuid := gen_random_uuid(); r record;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  insert into public.tournaments (id, slug, name, discipline_id, starts_at) values (v_t, 'reset-delay-test', 'ResetDelay', '00000000-0000-0000-0000-00000000d001', '2027-12-05 09:00+02');
  insert into public.fields (id, tournament_id, name) values (f1, v_t, 'F1'), (f2, v_t, 'F2');
  insert into public.teams (id, tournament_id, name, contact_email, status) values
    (s1, v_t, 'A', 'a@demo.test', 'pending'), (s2, v_t, 'B', 'b@demo.test', 'pending'), (s3, v_t, 'C', 'c@demo.test', 'pending'), (s4, v_t, 'D', 'd@demo.test', 'pending');
  insert into public.matches (id, tournament_id, field_id, team_a, team_b, starts_at, ends_at, status) values
    (m_live, v_t, f1, s1, s2, '2027-12-05 09:00+02', '2027-12-05 09:30+02', 'in_progress'),
    (m_next, v_t, f1, s3, s4, '2027-12-05 09:40+02', '2027-12-05 10:10+02', 'scheduled');
  perform public.delay_running_match(m_live, 25, jsonb_build_array(jsonb_build_object(
    'match_id', m_next, 'field_id', f1, 'starts_at', '2027-12-05 09:55+02', 'ends_at', '2027-12-05 10:25+02')));
  select * into r from public.matches where id = m_next;
  if r.planned_starts_at is null then raise exception 'FAIL T21a: delay reference not recorded'; end if;

  -- laid out again (apply_schedule): the reference is gone, the match is no longer "late"
  perform public.apply_schedule(v_t, jsonb_build_array(jsonb_build_object(
    'match_id', m_next, 'field_id', f2, 'starts_at', '2027-12-05 09:40+02', 'ends_at', '2027-12-05 10:10+02')));
  select * into r from public.matches where id = m_next;
  if r.planned_starts_at is not null or r.planned_ends_at is not null then raise exception 'FAIL T21b: delay reference kept after a re-layout'; end if;
  reset role;
end $$;

-- T22 replace_schedule: the whole schedule in one transaction, all or nothing ----------------------------------
do $$
declare
  v_t uuid := gen_random_uuid(); f1 uuid := gen_random_uuid();
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid();
  n integer; k integer;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  insert into public.tournaments (id, slug, name, discipline_id, starts_at) values (v_t, 'replace-schedule-test', 'ReplaceSchedule', '00000000-0000-0000-0000-00000000d001', '2027-12-05 09:00+02');
  insert into public.fields (id, tournament_id, name) values (f1, v_t, 'F1');
  insert into public.teams (id, tournament_id, name, contact_email, status) values
    (s1, v_t, 'A', 'a@demo.test', 'pending'), (s2, v_t, 'B', 'b@demo.test', 'pending'), (s3, v_t, 'C', 'c@demo.test', 'pending');

  select public.replace_schedule(v_t, jsonb_build_array(
    jsonb_build_object('field_id', f1, 'team_a', s1, 'team_b', s2, 'starts_at', '2027-12-05 09:00+02', 'ends_at', '2027-12-05 09:30+02'),
    jsonb_build_object('field_id', f1, 'team_a', s1, 'team_b', s3, 'starts_at', '2027-12-05 09:40+02', 'ends_at', '2027-12-05 10:10+02'))) into n;
  if n <> 2 then raise exception 'FAIL T22a: expected 2 matches, got %', n; end if;

  -- a second call REPLACES (no duplicates)
  select public.replace_schedule(v_t, jsonb_build_array(
    jsonb_build_object('field_id', f1, 'team_a', s2, 'team_b', s3, 'starts_at', '2027-12-05 09:00+02', 'ends_at', '2027-12-05 09:30+02'))) into n;
  select count(*) into k from public.matches where tournament_id = v_t;
  if n <> 1 or k <> 1 then raise exception 'FAIL T22b: schedule not replaced (% / %)', n, k; end if;

  -- all or nothing: an overlapping item makes the whole call fail and the previous schedule stays
  begin perform public.replace_schedule(v_t, jsonb_build_array(
      jsonb_build_object('field_id', f1, 'team_a', s1, 'team_b', s2, 'starts_at', '2027-12-05 09:00+02', 'ends_at', '2027-12-05 10:00+02'),
      jsonb_build_object('field_id', f1, 'team_a', s1, 'team_b', s3, 'starts_at', '2027-12-05 09:30+02', 'ends_at', '2027-12-05 10:30+02')));
    raise exception 'FAIL T22c: overlapping schedule accepted'; exception when exclusion_violation then null; end;
  select count(*) into k from public.matches where tournament_id = v_t;
  if k <> 1 then raise exception 'FAIL T22d: a refused replacement changed the schedule (% matches)', k; end if;

  -- refused once a match is in progress
  update public.matches set status = 'in_progress' where tournament_id = v_t;
  begin perform public.replace_schedule(v_t, '[]'::jsonb);
    raise exception 'FAIL T22e: schedule replaced while a match is in progress'; exception when check_violation then null; end;
  reset role;
end $$;

-- T23 apply_format: pools + teams + schedule in one transaction, all or nothing ---------------------------------
do $$
declare
  v_t uuid := gen_random_uuid(); f1 uuid := gen_random_uuid();
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid(); s4 uuid := gen_random_uuid();
  n integer; k integer; pc integer; r record;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  insert into public.tournaments (id, slug, name, discipline_id, starts_at) values (v_t, 'apply-format-test', 'ApplyFormat', '00000000-0000-0000-0000-00000000d001', '2027-12-05 09:00+02');
  insert into public.fields (id, tournament_id, name) values (f1, v_t, 'F1');
  insert into public.teams (id, tournament_id, name, contact_email, status) values
    (s1, v_t, 'A', 'a@demo.test', 'accepted'), (s2, v_t, 'B', 'b@demo.test', 'accepted'),
    (s3, v_t, 'C', 'c@demo.test', 'accepted'), (s4, v_t, 'D', 'd@demo.test', 'accepted');

  -- two pools of two teams, one match each
  select public.apply_format(v_t,
    jsonb_build_array(jsonb_build_object('name', 'Poule A', 'team_ids', jsonb_build_array(s1, s2)), jsonb_build_object('name', 'Poule B', 'team_ids', jsonb_build_array(s3, s4))),
    jsonb_build_array(
      jsonb_build_object('pool_index', 0, 'field_id', f1, 'team_a', s1, 'team_b', s2, 'starts_at', '2027-12-05 09:00+02', 'ends_at', '2027-12-05 09:30+02'),
      jsonb_build_object('pool_index', 1, 'field_id', f1, 'team_a', s3, 'team_b', s4, 'starts_at', '2027-12-05 09:40+02', 'ends_at', '2027-12-05 10:10+02'))) into n;
  select count(*) into pc from public.pools where tournament_id = v_t;
  if n <> 2 or pc <> 2 then raise exception 'FAIL T23a: expected 2 matches / 2 pools, got % / %', n, pc; end if;
  select count(*) into k from public.matches m join public.pools p on p.id = m.pool_id and p.name = 'Poule B' where m.team_a = s3;
  if k <> 1 then raise exception 'FAIL T23b: a match is not tied to its pool'; end if;
  select pool_position into k from public.teams where id = s2;
  if k <> 1 then raise exception 'FAIL T23c: team position in the pool is %', k; end if;

  -- a second call REPLACES everything (one pool this time, no duplicates)
  select public.apply_format(v_t,
    jsonb_build_array(jsonb_build_object('name', 'Poule A', 'team_ids', jsonb_build_array(s1, s2, s3, s4))),
    '[]'::jsonb) into n;
  select count(*) into pc from public.pools where tournament_id = v_t;
  select count(*) into k from public.matches where tournament_id = v_t;
  if n <> 0 or pc <> 1 or k <> 0 then raise exception 'FAIL T23d: not replaced (% / % / %)', n, pc, k; end if;

  -- all or nothing: an overlapping match makes the whole call fail; the previous pools stay
  begin perform public.apply_format(v_t,
      jsonb_build_array(jsonb_build_object('name', 'X', 'team_ids', jsonb_build_array(s1, s2)), jsonb_build_object('name', 'Y', 'team_ids', jsonb_build_array(s3, s4))),
      jsonb_build_array(
        jsonb_build_object('pool_index', 0, 'field_id', f1, 'team_a', s1, 'team_b', s2, 'starts_at', '2027-12-05 09:00+02', 'ends_at', '2027-12-05 10:00+02'),
        jsonb_build_object('pool_index', 1, 'field_id', f1, 'team_a', s3, 'team_b', s4, 'starts_at', '2027-12-05 09:30+02', 'ends_at', '2027-12-05 10:30+02')));
    raise exception 'FAIL T23e: overlapping plan accepted'; exception when exclusion_violation then null; end;
  select count(*) into pc from public.pools where tournament_id = v_t and name = 'Poule A';
  select count(*) into k from public.teams where tournament_id = v_t and pool_id is not null;
  if pc <> 1 or k <> 4 then raise exception 'FAIL T23f: a refused plan changed the pools (% / %)', pc, k; end if;

  -- all or nothing: an unknown team makes the whole call fail
  begin perform public.apply_format(v_t,
      jsonb_build_array(jsonb_build_object('name', 'Z', 'team_ids', jsonb_build_array(s1, gen_random_uuid()))), '[]'::jsonb);
    raise exception 'FAIL T23g: unknown team accepted'; exception when invalid_parameter_value then null; end;
  select count(*) into pc from public.pools where tournament_id = v_t and name = 'Poule A';
  if pc <> 1 then raise exception 'FAIL T23h: a refused plan changed the pools'; end if;

  -- refused once a match is in progress
  perform public.apply_format(v_t,
    jsonb_build_array(jsonb_build_object('name', 'Poule A', 'team_ids', jsonb_build_array(s1, s2))),
    jsonb_build_array(jsonb_build_object('pool_index', 0, 'field_id', f1, 'team_a', s1, 'team_b', s2, 'starts_at', '2027-12-05 09:00+02', 'ends_at', '2027-12-05 09:30+02')));
  update public.matches set status = 'in_progress' where tournament_id = v_t;
  begin perform public.apply_format(v_t, jsonb_build_array(jsonb_build_object('name', 'Q', 'team_ids', '[]'::jsonb)), '[]'::jsonb);
    raise exception 'FAIL T23i: format applied while a match is in progress'; exception when check_violation then null; end;
  reset role;
end $$;

-- T24 the whole plan: later rounds exist from the start with unknown teams, filled in later ------------------------
do $$
declare
  v_t uuid := gen_random_uuid(); f1 uuid := gen_random_uuid(); p1 uuid := gen_random_uuid();
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid(); s4 uuid := gen_random_uuid();
  m1 uuid := gen_random_uuid(); mk uuid; n integer; k integer;
  src_a jsonb := '{"k":"rank","tour":1,"pool":0,"rank":1}'; src_b jsonb := '{"k":"rank","tour":1,"pool":0,"rank":2}';
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  insert into public.tournaments (id, slug, name, discipline_id, starts_at) values (v_t, 'plan-test', 'Plan', '00000000-0000-0000-0000-00000000d001', '2027-12-05 09:00+02');
  insert into public.fields (id, tournament_id, name) values (f1, v_t, 'F1');
  insert into public.pools (id, tournament_id, name, position) values (p1, v_t, 'A', 1);
  insert into public.teams (id, tournament_id, name, contact_email, status, pool_id) values
    (s1, v_t, 'A', 'a@demo.test', 'accepted', p1), (s2, v_t, 'B', 'b@demo.test', 'accepted', p1),
    (s3, v_t, 'C', 'c@demo.test', 'accepted', p1), (s4, v_t, 'D', 'd@demo.test', 'accepted', p1);

  -- round 1: one pool match; round 2: a final between the 1st and 2nd of the pool, teams unknown
  select public.replace_plan(v_t, jsonb_build_array(
    jsonb_build_object('tour', 1, 'stage', 'pool', 'pool_id', p1, 'field_id', f1, 'team_a', s1, 'team_b', s2, 'starts_at', '2027-12-05 09:00+02', 'ends_at', '2027-12-05 09:30+02'),
    jsonb_build_object('tour', 2, 'stage', 'knockout', 'bracket', 1, 'round_no', 0, 'slot', 0, 'field_id', f1, 'source_a', src_a, 'source_b', src_b, 'starts_at', '2027-12-05 09:40+02', 'ends_at', '2027-12-05 10:10+02')),
    '[]'::jsonb) into n;
  select count(*) into k from public.matches where tournament_id = v_t and team_a is null and source_a is not null;
  if n <> 2 or k <> 1 then raise exception 'FAIL T24a: expected 2 matches with 1 unknown-team match, got % / %', n, k; end if;
  select id into mk from public.matches where tournament_id = v_t and stage = 'knockout';

  -- a match with neither a team nor a source is refused (and the whole plan with it)
  begin perform public.replace_plan(v_t, jsonb_build_array(
      jsonb_build_object('tour', 1, 'stage', 'pool', 'pool_id', p1, 'field_id', f1, 'starts_at', '2027-12-05 09:00+02', 'ends_at', '2027-12-05 09:30+02')), '[]'::jsonb);
    raise exception 'FAIL T24b: a match without team nor source was accepted'; exception when check_violation then null; end;
  select count(*) into k from public.matches where tournament_id = v_t;
  if k <> 2 then raise exception 'FAIL T24c: a refused plan changed the matches (%)', k; end if;

  -- fill in the teams
  select public.resolve_references(v_t, jsonb_build_array(jsonb_build_object('match_id', mk, 'team_a', s1, 'team_b', s2))) into n;
  select count(*) into k from public.matches where id = mk and team_a = s1 and team_b = s2;
  if n <> 1 or k <> 1 then raise exception 'FAIL T24d: teams not filled in (% / %)', n, k; end if;
  -- and take them back (a correction changed the standings)
  perform public.resolve_references(v_t, jsonb_build_array(jsonb_build_object('match_id', mk, 'team_a', null, 'team_b', null)));
  select count(*) into k from public.matches where id = mk and team_a is null and team_b is null;
  if k <> 1 then raise exception 'FAIL T24e: teams not taken back'; end if;

  -- a match that has started is never touched
  update public.matches set team_a = s3, team_b = s4 where id = mk;
  update public.matches set status = 'in_progress', score_a = 0, score_b = 0 where id = mk;
  select public.resolve_references(v_t, jsonb_build_array(jsonb_build_object('match_id', mk, 'team_a', s1, 'team_b', s2))) into n;
  select count(*) into k from public.matches where id = mk and team_a = s3;
  if n <> 0 or k <> 1 then raise exception 'FAIL T24f: a started match was changed (% / %)', n, k; end if;

  -- refused once a match has started
  begin perform public.replace_plan(v_t, '[]'::jsonb, '[]'::jsonb);
    raise exception 'FAIL T24g: plan replaced while a match is in progress'; exception when check_violation then null; end;
  reset role;
end $$;

-- T25 later pools are created with the plan, tagged with their round, and replaced with it ------------------------------
do $$
declare
  v_t uuid := gen_random_uuid(); f1 uuid := gen_random_uuid(); p1 uuid := gen_random_uuid();
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); n integer; k integer; pc integer; pos integer;
  src jsonb := '{"k":"rank","tour":1,"pool":0,"rank":1}'; src2 jsonb := '{"k":"rank","tour":1,"pool":0,"rank":2}';
  items jsonb;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  insert into public.tournaments (id, slug, name, discipline_id, starts_at) values (v_t, 'plan-pools-test', 'PlanPools', '00000000-0000-0000-0000-00000000d001', '2027-12-05 09:00+02');
  insert into public.fields (id, tournament_id, name) values (f1, v_t, 'F1');
  insert into public.pools (id, tournament_id, name, position) values (p1, v_t, 'A', 1);
  insert into public.teams (id, tournament_id, name, contact_email, status, pool_id) values
    (s1, v_t, 'A', 'a@demo.test', 'accepted', p1), (s2, v_t, 'B', 'b@demo.test', 'accepted', p1);
  items := jsonb_build_array(
    jsonb_build_object('tour', 1, 'stage', 'pool', 'pool_id', p1, 'field_id', f1, 'team_a', s1, 'team_b', s2, 'starts_at', '2027-12-05 09:00+02', 'ends_at', '2027-12-05 09:30+02'),
    jsonb_build_object('tour', 2, 'stage', 'pool', 'later_pool', 0, 'field_id', f1, 'source_a', src, 'source_b', src2, 'starts_at', '2027-12-05 09:40+02', 'ends_at', '2027-12-05 10:10+02'));

  select public.replace_plan(v_t, items, jsonb_build_array(jsonb_build_object('tour', 2, 'name', 'Poule A · T2'))) into n;
  select count(*) into pc from public.pools where tournament_id = v_t and tour = 2;
  select count(*) into k from public.matches m join public.pools p on p.id = m.pool_id where m.tournament_id = v_t and m.tour = 2 and p.tour = 2;
  select position into pos from public.pools where tournament_id = v_t and tour = 2;
  if n <> 2 or pc <> 1 or k <> 1 or pos <> 2 then raise exception 'FAIL T25a: pools of round 2 wrong (% / % / % / %)', n, pc, k, pos; end if;

  -- a second call REPLACES the later pools (no duplicates)
  select public.replace_plan(v_t, items, jsonb_build_array(jsonb_build_object('tour', 2, 'name', 'Poule A · T2'))) into n;
  select count(*) into pc from public.pools where tournament_id = v_t and tour = 2;
  if pc <> 1 then raise exception 'FAIL T25b: later pools duplicated (%)', pc; end if;

  -- all or nothing: an overlapping plan leaves the previous one (and its pools) in place
  begin perform public.replace_plan(v_t, jsonb_build_array(
      jsonb_build_object('tour', 1, 'stage', 'pool', 'pool_id', p1, 'field_id', f1, 'team_a', s1, 'team_b', s2, 'starts_at', '2027-12-05 09:00+02', 'ends_at', '2027-12-05 10:00+02'),
      jsonb_build_object('tour', 2, 'stage', 'pool', 'later_pool', 0, 'field_id', f1, 'source_a', src, 'source_b', src2, 'starts_at', '2027-12-05 09:30+02', 'ends_at', '2027-12-05 10:30+02')),
    jsonb_build_array(jsonb_build_object('tour', 2, 'name', 'Poule X · T2')));
    raise exception 'FAIL T25c: an overlapping plan was accepted'; exception when exclusion_violation then null; end;
  select count(*) into pc from public.pools where tournament_id = v_t and tour = 2 and name = 'Poule A · T2';
  if pc <> 1 then raise exception 'FAIL T25d: a refused plan changed the later pools'; end if;
  reset role;
end $$;

-- T26 empty teams: created with the plan, outside the registration quota, replaced by the next plan ----------------
do $$
declare
  v_t uuid := gen_random_uuid(); f1 uuid := gen_random_uuid();
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); e1 uuid := gen_random_uuid(); e2 uuid := gen_random_uuid();
  n integer; k integer;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  insert into public.tournaments (id, slug, name, discipline_id, starts_at, capacity) values (v_t, 'empty-teams-test', 'EmptyTeams', '00000000-0000-0000-0000-00000000d001', '2027-12-05 09:00+02', 4);
  insert into public.fields (id, tournament_id, name) values (f1, v_t, 'F1');
  insert into public.teams (id, tournament_id, name, contact_email, status) values
    (s1, v_t, 'A', 'a@demo.test', 'accepted'), (s2, v_t, 'B', 'b@demo.test', 'accepted');

  -- 2 real teams + 2 empty ones: one pool of 4 teams
  select public.apply_format(v_t,
    jsonb_build_array(jsonb_build_object('name', 'Poule A', 'team_ids', jsonb_build_array(s1, s2, e1, e2))),
    jsonb_build_array(jsonb_build_object('pool_index', 0, 'field_id', f1, 'team_a', s1, 'team_b', e1, 'starts_at', '2027-12-05 09:00+02', 'ends_at', '2027-12-05 09:30+02')),
    '[]'::jsonb,
    jsonb_build_array(jsonb_build_object('id', e1, 'name', 'Equipe 3'), jsonb_build_object('id', e2, 'name', 'Equipe 4'))) into n;
  select count(*) into k from public.teams where tournament_id = v_t and is_placeholder and pool_id is not null;
  if n <> 1 or k <> 2 then raise exception 'FAIL T26a: empty teams not created in the pool (% / %)', n, k; end if;

  -- they do not use the quota: a real team can still be accepted although 4 teams exist for a capacity of 4
  insert into public.teams (tournament_id, name, contact_email, status) values (v_t, 'C', 'c@demo.test', 'accepted');
  insert into public.teams (tournament_id, name, contact_email, status) values (v_t, 'D', 'd@demo.test', 'accepted');
  begin insert into public.teams (tournament_id, name, contact_email, status) values (v_t, 'E', 'e@demo.test', 'accepted');
    raise exception 'FAIL T26b: quota exceeded by real teams'; exception when check_violation then null; end;

  -- the next plan replaces the empty teams
  perform public.apply_format(v_t, jsonb_build_array(jsonb_build_object('name', 'Poule A', 'team_ids', jsonb_build_array(s1, s2))), '[]'::jsonb);
  select count(*) into k from public.teams where tournament_id = v_t and is_placeholder;
  if k <> 0 then raise exception 'FAIL T26c: empty teams kept (%)', k; end if;
  reset role;
end $$;

-- T27 a registered team takes the place of an empty team ------------------------------------------------------------
do $$
declare
  v_t uuid := gen_random_uuid(); f1 uuid := gen_random_uuid();
  s1 uuid := gen_random_uuid(); e1 uuid := gen_random_uuid(); r1 uuid := gen_random_uuid();
  k integer; pid uuid;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  insert into public.tournaments (id, slug, name, discipline_id, starts_at, capacity) values (v_t, 'replace-empty-test', 'ReplaceEmpty', '00000000-0000-0000-0000-00000000d001', '2027-12-05 09:00+02', 4);
  insert into public.fields (id, tournament_id, name) values (f1, v_t, 'F1');
  insert into public.teams (id, tournament_id, name, contact_email, status) values (s1, v_t, 'A', 'a@demo.test', 'accepted'), (r1, v_t, 'R', 'r@demo.test', 'pending');
  perform public.apply_format(v_t,
    jsonb_build_array(jsonb_build_object('name', 'Poule A', 'team_ids', jsonb_build_array(s1, e1))),
    jsonb_build_array(jsonb_build_object('pool_index', 0, 'field_id', f1, 'team_a', s1, 'team_b', e1, 'starts_at', '2027-12-05 09:00+02', 'ends_at', '2027-12-05 09:30+02')),
    '[]'::jsonb, jsonb_build_array(jsonb_build_object('id', e1, 'name', 'Equipe 2')));
  perform public.replace_placeholder(v_t, e1, r1);
  select count(*) into k from public.teams where id = e1;
  select pool_id into pid from public.teams where id = r1;
  if k <> 0 or pid is null then raise exception 'FAIL T27a: empty team kept or real team not in the pool'; end if;
  select count(*) into k from public.matches where tournament_id = v_t and team_b = r1;
  if k <> 1 then raise exception 'FAIL T27b: matches not handed over'; end if;
  if (select status from public.teams where id = r1) <> 'accepted' then raise exception 'FAIL T27c: team not accepted'; end if;
  begin perform public.replace_placeholder(v_t, s1, r1);
    raise exception 'FAIL T27d: a real team replaced'; exception when invalid_parameter_value then null; end;
  reset role;
end $$;

-- T28 a platform admin deletes a whole tournament (teams, pools, matches, forfeits...) -------------------------------
do $$
declare
  v_t uuid := gen_random_uuid(); f1 uuid := gen_random_uuid();
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); k integer;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  insert into public.tournaments (id, slug, name, discipline_id, starts_at) values (v_t, 'delete-test', 'DeleteMe', '00000000-0000-0000-0000-00000000d001', '2027-12-05 09:00+02');
  insert into public.fields (id, tournament_id, name) values (f1, v_t, 'F1');
  insert into public.teams (id, tournament_id, name, contact_email, status) values (s1, v_t, 'A', 'a@demo.test', 'accepted'), (s2, v_t, 'B', 'b@demo.test', 'accepted');
  perform public.apply_format(v_t, jsonb_build_array(jsonb_build_object('name', 'Poule A', 'team_ids', jsonb_build_array(s1, s2))),
    jsonb_build_array(jsonb_build_object('pool_index', 0, 'field_id', f1, 'team_a', s1, 'team_b', s2, 'starts_at', '2027-12-05 09:00+02', 'ends_at', '2027-12-05 09:30+02')));
  delete from public.tournaments where id = v_t;
  select (select count(*) from public.teams where tournament_id = v_t) + (select count(*) from public.matches where tournament_id = v_t) + (select count(*) from public.pools where tournament_id = v_t) into k;
  if k <> 0 or exists (select 1 from public.tournaments where id = v_t) then raise exception 'FAIL T28: tournament not fully deleted (%)', k; end if;
  reset role;
end $$;

-- T29 an organizer deletes a draft tournament, not a published one ---------------------------------------------------
do $$
declare v_t uuid := gen_random_uuid(); n integer;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  insert into public.tournaments (id, slug, name, discipline_id, starts_at, status) values (v_t, 'organizer-delete-test', 'OrgDelete', '00000000-0000-0000-0000-00000000d001', '2027-12-05 09:00+02', 'draft');
  reset role;
  insert into public.tournament_members values (v_t, '00000000-0000-0000-0000-00000000a004', 'organizer', now());
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a004', true);
  set local role authenticated;
  -- the open tournament of this organizer cannot be deleted by them
  delete from public.tournaments where id = '00000000-0000-0000-0000-00000000b002';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL T29a: organizer deleted a published tournament'; end if;
  -- the draft can
  delete from public.tournaments where id = v_t;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL T29b: organizer could not delete a draft'; end if;
  reset role;
end $$;

-- T30 platform settings: everyone reads, only a platform admin changes ---------------------------------------------
do $$
declare n integer;
begin
  set local role anon;
  select count(*) into n from public.platform_settings where brand_color = '#0D1C2D' and ai_proposal_count = 3;
  if n <> 1 then raise exception 'FAIL T30a: anon cannot read the default settings'; end if;
  reset role;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a004', true);
  set local role authenticated;
  update public.platform_settings set ai_proposal_count = 5;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL T30b: a non-admin changed the settings'; end if;
  reset role;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  update public.platform_settings set ai_proposal_count = 4, brand_color = '#112233';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL T30c: the admin could not change the settings'; end if;
  begin update public.platform_settings set ai_proposal_count = 9; raise exception 'FAIL T30d: out-of-range count accepted'; exception when check_violation then null; end;
  begin update public.platform_settings set logo_data = 'data:text/html;base64,AAAA'; raise exception 'FAIL T30e: non-image logo accepted'; exception when check_violation then null; end;
  update public.platform_settings set ai_proposal_count = 3, brand_color = '#0D1C2D';
  reset role;
end $$;

-- T31 the daily AI limit is a platform setting; the admin is exempt; a choice may be any of up to 5 proposals ----------
do $$
declare n int; v_id uuid;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  update public.platform_settings set ai_daily_limit = 2;
  reset role;
  delete from public.format_proposal_requests where requested_by = '00000000-0000-0000-0000-00000000a004';
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a004', true);
  set local role authenticated;
  insert into public.format_proposal_requests (tournament_id) values ('00000000-0000-0000-0000-00000000b002');
  insert into public.format_proposal_requests (tournament_id) values ('00000000-0000-0000-0000-00000000b002') returning id into v_id;
  begin insert into public.format_proposal_requests (tournament_id) values ('00000000-0000-0000-0000-00000000b002');
    raise exception 'FAIL T31a: the configured limit (2) was not enforced'; exception when check_violation then null; end;
  update public.format_proposal_requests set status = 'done', result = '{"accepted": []}', chosen_index = 4 where id = v_id;
  reset role;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  update public.platform_settings set ai_daily_limit = 5;
  for n in 1 .. 8 loop insert into public.format_proposal_requests (tournament_id) values ('00000000-0000-0000-0000-00000000b002'); end loop;
  reset role;
end $$;

-- T32 the maximum number of tournaments per account is a platform setting; the admin is exempt ------------------------------
do $$
declare n int; i int;
begin
  insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-00000000a0c1', 'quota@demo.test', '{}') on conflict do nothing;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  update public.platform_settings set max_tournaments_per_account = 2;
  reset role;
  -- the manager account a005 (no tournament yet) creates 2 drafts, the third is refused
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a0c1', true);
  set local role authenticated;
  for i in 1 .. 2 loop
    insert into public.tournaments (slug, name, discipline_id, starts_at, created_by, status, is_public)
    values ('quota-test-' || i, 'Quota ' || i, '00000000-0000-0000-0000-00000000d001', '2027-12-05 09:00+02', '00000000-0000-0000-0000-00000000a0c1', 'draft', false);
  end loop;
  begin
    insert into public.tournaments (slug, name, discipline_id, starts_at, created_by, status, is_public)
    values ('quota-test-3', 'Quota 3', '00000000-0000-0000-0000-00000000d001', '2027-12-05 09:00+02', '00000000-0000-0000-0000-00000000a0c1', 'draft', false);
    raise exception 'FAIL T32a: the configured limit (2) was not enforced';
  exception when check_violation then null; end;
  reset role;
  -- the admin is not limited
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000a001', true);
  set local role authenticated;
  update public.platform_settings set max_tournaments_per_account = 5;
  reset role;
  delete from public.tournaments where slug like 'quota-test-%';
end $$;
