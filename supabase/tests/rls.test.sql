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
    insert into public.tournaments (slug, name, discipline_id, starts_at)
    values ('x', 'x', '00000000-0000-0000-0000-00000000d001', now());
    raise exception 'FAIL T2g: manager created a tournament';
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
    insert into public.tournaments (slug, name, discipline_id, starts_at)
    values ('y', 'y', '00000000-0000-0000-0000-00000000d001', now());
    raise exception 'FAIL T4c: organizer created a tournament';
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
