-- seed_demo_tournaments.sql — DEV / DEMO ONLY. Re-runnable: it REPLACES its own 5 tournaments (ids ...b101 to ...b105)
-- and everything attached to them. Nothing else is touched (the Hackathon of seed_tournament.sql, accounts, sports).
--
-- Prerequisites, in this order: the migrations, seed_disciplines.sql, and an ACCOUNT for the owner below
-- (sign up on the site first: the seed does not create accounts and never sets a password).
--
-- OWNER: change the e-mail on the line "c_owner_email" if needed. It is the only place where it appears.
-- (If this file is pushed to a PUBLIC repository, that address becomes public: replace it before pushing.)
--
-- What it creates (same owner for all; the 16 funny team names of seed_tournament.sql are reused):
--   1. "Coupe du Compilateur"        football à 5   FINISHED  16 teams, 2 rounds: 4 pools of 4, then a final phase (main + consolation bracket)   (every match played, with scores)
--   2. "Le Tournoi du Pull Request"  basket 3x3     RUNNING   2 rounds: 3 pools of 4, then a direct-elimination bracket of 8 (quarter-finals: the 2 first of each pool + the 2 best 3rds)
--                                                             (some pool matches played, one in progress, the rest to come; the bracket is planned too, teams to be
--                                                              determined; the AI's first proposal is the chosen format)
--   3. "Challenge Hand-Over"         handball       OPEN      one pool of 8, 2 x 20 min             (registrations: 6 accepted, 1 pending, 1 waiting list)
--   4. "Badminton Open Source"       badminton      DRAFT     4 pools of 3, 2 sets to 21            (private, no team yet)
--   5. "Volley des Développeurs"     volleyball     FINISHED  2 pools of 4, sets AND points of each set recorded (shows the set-based tie-breakers)
-- Times of the running tournament follow the moment the seed is run (it starts 2 hours before), the finished one is in the past.

-- ---------------------------------------------------------------------------------------------
-- helpers (session-local, they disappear at the end of the session)
-- ---------------------------------------------------------------------------------------------

-- work table of the schedule builder: created once per session, emptied by each call
do $$ begin if to_regclass('pg_temp.seed_queue') is not null then drop table pg_temp.seed_queue; end if; end $$;
create temp table seed_queue (seq serial, pool_id uuid, rnd integer, team_a uuid, team_b uuid, placed boolean default false);

-- the 16 team names of seed_tournament.sql, in the same order
create function pg_temp.seed_names() returns text[] language sql immutable as $$
  select array[
    'Les Block-Chaînes', 'Ace as a Service', 'Les Passeurs de Paquets', 'Les Libéros Linux',
    'Attaque DDoS', 'Git Push --Force', 'Les 404 Introuvables', 'Les Débogueurs Anonymes',
    'Ctrl+Alt+Smash', 'Les Pare-Feu Percés', 'Les Smash-Cookies', 'Les Mots de Passe 123456',
    'Les Lag Spikes', 'Le Cloud Hybride', 'Les Zéros et les Uns', 'Wi-Fi Faible, Smash Fort'
  ];
$$;

-- a small deterministic number from a text (same input, same number: the seed gives the same scores every time)
create function pg_temp.seed_hash(p_key text) returns integer language sql immutable as $$
  select ('x' || substr(md5(p_key), 1, 6))::bit(24)::integer;
$$;

-- a plausible final score for the sport (a, b). Sets sports store the number of sets won.
create function pg_temp.seed_score(p_sport text, p_key text) returns integer[] language plpgsql immutable as $$
declare
  h1 integer := pg_temp.seed_hash(p_key || 'a');
  h2 integer := pg_temp.seed_hash(p_key || 'b');
  a_wins boolean := pg_temp.seed_hash(p_key || 'w') % 2 = 0;
begin
  case p_sport
    when 'football-5' then return array[h1 % 6, h2 % 6];                 -- draws happen
    when 'handball'   then return array[18 + h1 % 14, 18 + h2 % 14];
    when 'basketball-3x3' then                                          -- first to 21, never a draw
      return case when a_wins then array[21, 7 + h2 % 13] else array[7 + h1 % 13, 21] end;
    else                                                                -- sets (badminton, volleyball): 2-0 or 2-1
      return case when a_wins then array[2, h1 % 2] else array[h2 % 2, 2] end;
  end case;
end;
$$;

-- the sets of a match of a sets sport, as [[pointsA, pointsB], ...] (team A first): 2 sets to win, 2-0 or 2-1.
-- The winner takes a set with the target score (25, or 15 in the deciding set for volleyball; 21 for badminton).
create function pg_temp.seed_sets(p_sport text, p_key text) returns jsonb language plpgsql immutable as $$
declare
  a_wins boolean := pg_temp.seed_hash(p_key || 'w') % 2 = 0;
  three boolean := pg_temp.seed_hash(p_key || 'three') % 2 = 0;
  lost_at integer := pg_temp.seed_hash(p_key || 'lost') % 2 + 1;   -- which of the first two sets the loser takes (3-set match)
  n integer := case when three then 3 else 2 end;
  i integer; target integer; low integer; sets jsonb := '[]'::jsonb; winner_takes boolean;
begin
  for i in 1 .. n loop
    target := case when p_sport = 'volleyball' and i = 3 then 15 when p_sport = 'volleyball' then 25 else 21 end;
    low := (target / 3) + pg_temp.seed_hash(p_key || 'p' || i) % (target / 2);   -- never reaches target - 1: no extra points
    winner_takes := not (three and i = lost_at);
    sets := sets || jsonb_build_array(case when winner_takes = a_wins then jsonb_build_array(target, low) else jsonb_build_array(low, target) end);
  end loop;
  return sets;
end;
$$;

-- tournament + fields + pools + teams (names reused), teams dealt into the pools in order, like the app does
create function pg_temp.seed_tournament(
  p_id uuid, p_index integer, p_owner uuid, p_slug text, p_name text, p_sport text, p_starts_at timestamptz,
  p_venue text, p_capacity integer, p_status text, p_public boolean, p_description text, p_rules jsonb,
  p_fields integer, p_pools integer, p_name_offset integer, p_accepted integer, p_pending integer, p_waitlisted integer
) returns void language plpgsql as $$
declare
  n integer; total integer := p_accepted + p_pending + p_waitlisted; v_status text; v_team uuid; v_pool uuid;
begin
  insert into public.tournaments (id, slug, name, discipline_id, starts_at, venue, capacity, rules, format_description, status, is_public, created_by)
  select p_id, p_slug, p_name, d.id, p_starts_at, p_venue, p_capacity, p_rules, p_description, p_status, p_public, p_owner
  from public.disciplines d where d.slug = p_sport;
  if not found then raise exception 'Sport % introuvable : exécutez d''abord seed_disciplines.sql', p_sport; end if;

  for n in 1 .. p_fields loop
    insert into public.fields (id, tournament_id, name)
    values (('00000000-0000-0000-0000-0000000f' || lpad((p_index * 10 + n)::text, 4, '0'))::uuid, p_id, 'Terrain ' || n);
  end loop;

  for n in 1 .. p_pools loop
    insert into public.pools (id, tournament_id, name, position)
    values (('00000000-0000-0000-0000-0000000c' || lpad((p_index * 10 + n)::text, 4, '0'))::uuid, p_id, 'Poule ' || chr(64 + n), n);
  end loop;

  for n in 1 .. total loop
    v_status := case when n <= p_accepted then 'accepted' when n <= p_accepted + p_pending then 'pending' else 'waitlisted' end;
    v_team := ('00000000-0000-0000-0000-0000000e' || lpad((p_index * 100 + n)::text, 4, '0'))::uuid;
    -- accepted teams of a tournament with pools are dealt one by one: team n goes to pool ((n-1) mod pools) + 1
    v_pool := case when v_status = 'accepted' and p_pools > 0
                   then ('00000000-0000-0000-0000-0000000c' || lpad((p_index * 10 + ((n - 1) % p_pools) + 1)::text, 4, '0'))::uuid end;
    insert into public.teams (id, tournament_id, pool_id, pool_position, name, contact_email, status)
    values (v_team, p_id, v_pool, case when v_pool is not null then (n - 1) / p_pools end,
            (pg_temp.seed_names())[((p_name_offset + n - 1) % 16) + 1], 'equipe' || ((p_name_offset + n - 1) % 16 + 1) || '@demo.test', v_status);
  end loop;
end;
$$;

-- round-robin inside every pool (circle method, same as the application), placed greedily on the fields:
-- a slot never has a field used twice nor a team playing twice. All matches start 'scheduled'.
create function pg_temp.seed_schedule(p_id uuid, p_start timestamptz, p_duration integer, p_break integer) returns void language plpgsql as $$
declare
  pool record; ids uuid[]; m integer; r integer; i integer; rot uuid[]; fields uuid[]; slot integer := 0; used integer; busy uuid[]; q record; remaining integer;
begin
  truncate seed_queue;
  for pool in select id, position from public.pools where tournament_id = p_id order by position loop
    select array_agg(t.id order by t.pool_position, t.name) into ids from public.teams t where t.pool_id = pool.id and t.status = 'accepted';
    if ids is null or cardinality(ids) < 2 then continue; end if;
    if cardinality(ids) % 2 = 1 then ids := ids || null::uuid; end if;        -- a bye for an odd pool
    m := cardinality(ids);
    for r in 0 .. m - 2 loop
      for i in 1 .. m / 2 loop
        if ids[i] is not null and ids[m + 1 - i] is not null then
          insert into seed_queue (pool_id, rnd, team_a, team_b) values (pool.id, r, ids[i], ids[m + 1 - i]);
        end if;
      end loop;
      rot := ids[1:1] || ids[m:m] || ids[2:m - 1];                            -- keep the first, rotate the others
      ids := rot;
    end loop;
  end loop;

  select array_agg(f.id order by f.name) into fields from public.fields f where f.tournament_id = p_id;
  loop
    select count(*) into remaining from seed_queue where not placed;
    exit when remaining = 0;
    used := 0; busy := '{}';
    for q in select * from seed_queue where not placed order by rnd, (select position from public.pools where id = pool_id), seq loop
      exit when used >= cardinality(fields);
      if q.team_a = any(busy) or q.team_b = any(busy) then continue; end if;
      used := used + 1;
      busy := busy || q.team_a || q.team_b;
      insert into public.matches (tournament_id, pool_id, field_id, team_a, team_b, starts_at, ends_at, status)
      values (p_id, q.pool_id, fields[used], q.team_a, q.team_b,
              p_start + make_interval(mins => slot * (p_duration + p_break)),
              p_start + make_interval(mins => slot * (p_duration + p_break) + p_duration), 'scheduled');
      update seed_queue set placed = true where seq = q.seq;
    end loop;
    slot := slot + 1;
  end loop;
  truncate seed_queue;
end;
$$;

-- plays the tournament: 'all' = every match finished; 'live' = what is over is finished, what is under way is in progress,
-- the rest stays scheduled (relative to now()). Scores follow the sport.
create function pg_temp.seed_play(p_id uuid, p_sport text, p_mode text) returns void language plpgsql as $$
declare m record; s integer[]; v_status text; sets jsonb;
begin
  for m in select id, starts_at, ends_at from public.matches where tournament_id = p_id loop
    v_status := case when p_mode = 'all' then 'done'
                     when m.ends_at <= now() then 'done'
                     when m.starts_at <= now() then 'in_progress'
                     else 'scheduled' end;
    s := pg_temp.seed_score(p_sport, m.id::text);
    if v_status = 'done' and p_sport = 'volleyball' then
      -- the points of each set are recorded; the sets won follow from them
      sets := pg_temp.seed_sets(p_sport, m.id::text);
      update public.matches set status = 'done', set_scores = sets,
        score_a = (select count(*) from jsonb_array_elements(sets) e where (e ->> 0)::int > (e ->> 1)::int),
        score_b = (select count(*) from jsonb_array_elements(sets) e where (e ->> 0)::int < (e ->> 1)::int)
      where id = m.id;
    elsif v_status = 'done' then
      update public.matches set status = 'done', score_a = s[1], score_b = s[2] where id = m.id;
    elsif v_status = 'in_progress' then
      update public.matches set status = 'in_progress', score_a = s[1] / 2, score_b = s[2] / 2 where id = m.id;  -- partial score
    end if;
  end loop;
end;
$$;

-- plays the POOLS of a tournament with strict results (nobody ties on points, so the ranking is the same everywhere): in every pool
-- the team placed first beats the others, the second beats the third and the fourth... The margins follow the match id.
create function pg_temp.seed_play_ranked(p_id uuid) returns void language plpgsql as $$
declare m record; loser integer; margin integer;
begin
  for m in
    select x.id, a.pool_position as pa, b.pool_position as pb from public.matches x
      join public.teams a on a.id = x.team_a join public.teams b on b.id = x.team_b
     where x.tournament_id = p_id and x.stage = 'pool'
  loop
    loser := pg_temp.seed_hash(m.id::text || 'g') % 3;
    margin := 1 + pg_temp.seed_hash(m.id::text || 'm') % 3;
    update public.matches set status = 'done', score_a = case when m.pa < m.pb then loser + margin else loser end,
                                                 score_b = case when m.pa < m.pb then loser else loser + margin end where id = m.id;
  end loop;
end;
$$;

-- the final phase of a 16-team tournament (4 pools of 4, 2 qualifiers per pool): a MAIN bracket (the 2 first of each pool) and a
-- CONSOLATION bracket (the 3rd and 4th of each pool), 8 teams each: quarter-finals, semi-finals, final. Planned like the application
-- does (teams from sources), then played: the teams are filled in from the pools' ranking, every match has a winner.
--   seeds of a bracket (rank r0 = 1 main, 3 consolation): 1..4 = r0 of pools A..D, 5..8 = r0+1 of pools A..D; bracket of 8 positions
--   1-8, 4-5, 2-7, 3-6; rounds follow each other (4 fields), the main bracket first.
create function pg_temp.seed_bracket_played(p_id uuid, p_duration integer, p_break integer) returns void language plpgsql as $$
declare
  fields uuid[]; t0 timestamptz; step interval := make_interval(mins => p_duration + p_break); len interval := make_interval(mins => p_duration);
  b integer; r0 integer; qf_at timestamptz; rk text := '{"k":"rank","tour":1,"pool":%s,"rank":%s}'; win text := '{"k":"winner","tour":2,"bracket":%s,"round":%s,"slot":%s}';
  m record; tid_a uuid; tid_b uuid; hh integer; loser integer; margin integer; a_wins boolean; rnd integer;
begin
  select array_agg(f.id order by f.name) into fields from public.fields f where f.tournament_id = p_id;
  select max(ends_at) + make_interval(mins => p_break) into t0 from public.matches where tournament_id = p_id;
  for b in 1 .. 2 loop
    r0 := case when b = 1 then 1 else 3 end;
    qf_at := t0 + (b - 1) * step;
    insert into public.matches (tournament_id, tour, stage, bracket, round_no, slot, field_id, source_a, source_b, starts_at, ends_at) values
      (p_id, 2, 'knockout', b, 0, 0, fields[1], format(rk, 0, r0)::jsonb, format(rk, 3, r0 + 1)::jsonb, qf_at, qf_at + len),
      (p_id, 2, 'knockout', b, 0, 1, fields[2], format(rk, 3, r0)::jsonb, format(rk, 0, r0 + 1)::jsonb, qf_at, qf_at + len),
      (p_id, 2, 'knockout', b, 0, 2, fields[3], format(rk, 1, r0)::jsonb, format(rk, 2, r0 + 1)::jsonb, qf_at, qf_at + len),
      (p_id, 2, 'knockout', b, 0, 3, fields[4], format(rk, 2, r0)::jsonb, format(rk, 1, r0 + 1)::jsonb, qf_at, qf_at + len);
    insert into public.matches (tournament_id, tour, stage, bracket, round_no, slot, field_id, source_a, source_b, starts_at, ends_at) values
      (p_id, 2, 'knockout', b, 1, 0, fields[(b - 1) * 2 + 1], format(win, b, 0, 0)::jsonb, format(win, b, 0, 1)::jsonb, t0 + 2 * step, t0 + 2 * step + len),
      (p_id, 2, 'knockout', b, 1, 1, fields[(b - 1) * 2 + 2], format(win, b, 0, 2)::jsonb, format(win, b, 0, 3)::jsonb, t0 + 2 * step, t0 + 2 * step + len),
      (p_id, 2, 'knockout', b, 2, 0, fields[b], format(win, b, 1, 0)::jsonb, format(win, b, 1, 1)::jsonb, t0 + 3 * step, t0 + 3 * step + len);
  end loop;

  -- play it round by round: fill in the teams from the sources, then a winner
  for rnd in 0 .. 2 loop
    for m in select id, source_a, source_b from public.matches where tournament_id = p_id and stage = 'knockout' and round_no = rnd order by bracket, slot loop
      tid_a := case when m.source_a ->> 'k' = 'rank'
        then (select t.id from public.teams t join public.pools p on p.id = t.pool_id where p.tournament_id = p_id and p.position = (m.source_a ->> 'pool')::int + 1 and t.pool_position = (m.source_a ->> 'rank')::int - 1)
        else (select case when w.score_a > w.score_b then w.team_a else w.team_b end from public.matches w where w.tournament_id = p_id and w.stage = 'knockout'
               and w.bracket = (m.source_a ->> 'bracket')::int and w.round_no = (m.source_a ->> 'round')::int and w.slot = (m.source_a ->> 'slot')::int) end;
      tid_b := case when m.source_b ->> 'k' = 'rank'
        then (select t.id from public.teams t join public.pools p on p.id = t.pool_id where p.tournament_id = p_id and p.position = (m.source_b ->> 'pool')::int + 1 and t.pool_position = (m.source_b ->> 'rank')::int - 1)
        else (select case when w.score_a > w.score_b then w.team_a else w.team_b end from public.matches w where w.tournament_id = p_id and w.stage = 'knockout'
               and w.bracket = (m.source_b ->> 'bracket')::int and w.round_no = (m.source_b ->> 'round')::int and w.slot = (m.source_b ->> 'slot')::int) end;
      hh := pg_temp.seed_hash(m.id::text || 'ko');
      loser := hh % 3; margin := 1 + (hh / 3) % 3; a_wins := (hh / 9) % 2 = 0;   -- no draw in a bracket
      update public.matches set team_a = tid_a, team_b = tid_b, status = 'done',
        score_a = case when a_wins then loser + margin else loser end, score_b = case when a_wins then loser else loser + margin end where id = m.id;
    end loop;
  end loop;
end;
$$;

-- the second round of "Le Tournoi du Pull Request": a direct-elimination bracket of 8 (quarter-finals) for 12 teams in 3 pools: the 2 first
-- of each pool (6 teams) + the 2 BEST 3rds. Planned from the start like the application does (migration 0025): teams unknown, each side
-- says where it comes from.
--   seeds: 1 = 1st of A, 2 = 1st of B, 3 = 1st of C, 4 = 2nd of A, 5 = 2nd of B, 6 = 2nd of C, 7 = best 3rd, 8 = 2nd best 3rd;
--   bracket positions 1-8, 4-5, 2-7, 3-6: quarter-finals 1st A v 2nd best 3rd, 2nd A v 2nd B, 1st B v best 3rd, 1st C v 2nd C;
--   semi-finals: winners of the 1st and 2nd quarter, of the 3rd and 4th; final.
-- The rounds follow each other after the last pool match (and its break), two fields.
create function pg_temp.seed_bracket(p_id uuid, p_duration integer, p_break integer) returns void language plpgsql as $$
declare
  fields uuid[]; t0 timestamptz; step interval := make_interval(mins => p_duration + p_break); len interval := make_interval(mins => p_duration);
  rk text := '{"k":"rank","tour":1,"pool":%s,"rank":%s}'; win text := '{"k":"winner","tour":2,"bracket":1,"round":%s,"slot":%s}';
  best text := '{"k":"best","tour":1,"rank":3,"nth":%s}';
begin
  select array_agg(f.id order by f.name) into fields from public.fields f where f.tournament_id = p_id;
  select max(ends_at) + make_interval(mins => p_break) into t0 from public.matches where tournament_id = p_id;
  -- quarter-finals (4 matches, 2 fields: two slots)
  insert into public.matches (tournament_id, tour, stage, bracket, round_no, slot, field_id, source_a, source_b, starts_at, ends_at) values
    (p_id, 2, 'knockout', 1, 0, 0, fields[1], format(rk, 0, 1)::jsonb, format(best, 2)::jsonb, t0, t0 + len),
    (p_id, 2, 'knockout', 1, 0, 1, fields[2], format(rk, 0, 2)::jsonb, format(rk, 1, 2)::jsonb, t0, t0 + len),
    (p_id, 2, 'knockout', 1, 0, 2, fields[1], format(rk, 1, 1)::jsonb, format(best, 1)::jsonb, t0 + step, t0 + step + len),
    (p_id, 2, 'knockout', 1, 0, 3, fields[2], format(rk, 2, 1)::jsonb, format(rk, 2, 2)::jsonb, t0 + step, t0 + step + len);
  -- semi-finals
  insert into public.matches (tournament_id, tour, stage, bracket, round_no, slot, field_id, source_a, source_b, starts_at, ends_at) values
    (p_id, 2, 'knockout', 1, 1, 0, fields[1], format(win, 0, 0)::jsonb, format(win, 0, 1)::jsonb, t0 + 2 * step, t0 + 2 * step + len),
    (p_id, 2, 'knockout', 1, 1, 1, fields[2], format(win, 0, 2)::jsonb, format(win, 0, 3)::jsonb, t0 + 2 * step, t0 + 2 * step + len);
  -- final
  insert into public.matches (tournament_id, tour, stage, bracket, round_no, slot, field_id, source_a, source_b, starts_at, ends_at) values
    (p_id, 2, 'knockout', 1, 2, 0, fields[1], format(win, 1, 0)::jsonb, format(win, 1, 1)::jsonb, t0 + 3 * step, t0 + 3 * step + len);
end;
$$;

-- the AI's three proposals for that tournament, the first one chosen (what the organizer would have done on the "AI format" tab).
-- Stored the way the application stores a validated result; the chosen proposal is also merged into the tournament rules (see below).
create function pg_temp.seed_ai_choice(p_id uuid, p_owner uuid) returns void language plpgsql as $$
begin
  insert into public.format_proposal_requests (tournament_id, requested_by, status, chosen_index, result)
  values (p_id, p_owner, 'done', 0, $json$
  {
    "interpreted": {
      "rules": {"pool_count": 3, "match_duration_minutes": 15, "break_minutes": 5, "scoring": {"points_to_win": 21},
                "rounds": {"count": 2, "list": [{"type": "pools"}, {"type": "knockout", "brackets": 1, "size": 8}]}},
      "notes": ["3 poules puis une élimination directe : 2 tours", "L'élimination directe s'adapte au nombre d'équipes : 12 équipes, un tableau de 8 (quarts de finale)."]
    },
    "interpreted_violations": [],
    "accepted": [
      {"title": "3 poules puis quarts de finale",
       "summary": "3 poules de 4 équipes, puis un tableau de 8 équipes en quarts de finale : les 2 premiers de chaque poule et les 2 meilleurs troisièmes.",
       "wish_fit": "full", "deviations": [], "adjustments": [],
       "overrides": {"pool_count": 3, "match_duration_minutes": 15, "break_minutes": 5, "scoring": {"points_to_win": 21},
                     "rounds": {"count": 2, "list": [{"type": "pools"}, {"type": "knockout", "brackets": 1, "size": 8}]}},
       "feasibility": {"teams": 12, "poolSizes": [4, 4, 4], "matchCount": 25, "totalMinutes": 260, "budgetMinutes": null, "overrunMinutes": 0}},
      {"title": "4 poules de 3 puis demi-finales",
       "summary": "4 poules de 3 équipes, puis le premier de chaque poule joue des demi-finales (tableau de 4) et une finale.",
       "wish_fit": "alternative", "deviations": ["4 poules de 3 au lieu de 3 poules de 4 : seuls les premiers de poule se qualifient."], "adjustments": [],
       "overrides": {"pool_count": 4, "match_duration_minutes": 15, "break_minutes": 5, "scoring": {"points_to_win": 21},
                     "rounds": {"count": 2, "list": [{"type": "pools"}, {"type": "knockout", "brackets": 1, "size": 4}]}},
       "feasibility": {"teams": 12, "poolSizes": [3, 3, 3, 3], "matchCount": 15, "totalMinutes": 160, "budgetMinutes": null, "overrunMinutes": 0}},
      {"title": "3 poules seulement",
       "summary": "3 poules de 4 équipes, tout le monde rencontre tout le monde, sans phase finale.",
       "wish_fit": "alternative", "deviations": ["Pas d'élimination directe : un seul tour de poules."], "adjustments": [],
       "overrides": {"pool_count": 3, "match_duration_minutes": 15, "break_minutes": 5, "scoring": {"points_to_win": 21}, "rounds": {"count": 1, "list": []}},
       "feasibility": {"teams": 12, "poolSizes": [4, 4, 4], "matchCount": 18, "totalMinutes": 175, "budgetMinutes": null, "overrunMinutes": 0}}
    ],
    "rejected_count": 0, "duplicates": 0, "interpretation_omitted": false
  }
  $json$::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- the seed
-- ---------------------------------------------------------------------------------------------
do $$
declare
  c_owner_email constant text := 'organizer@demo.test';   -- <<< the owner of the 4 tournaments
  v_owner uuid;
  v_now timestamptz := now();
  -- 127 min ago = 6 slots of 20 min + 7 min: right now a match is 7 minutes in (so one is IN PROGRESS), earlier ones are finished
  v_run_start timestamptz := date_trunc('minute', now()) - interval '127 minutes';
begin
  select u.id into v_owner from auth.users u where lower(u.email) = lower(c_owner_email);
  if v_owner is null then
    raise exception 'Compte % introuvable : créez-le d''abord (page d''inscription du site), puis relancez ce fichier.', c_owner_email;
  end if;
  if not exists (select 1 from public.profiles p where p.id = v_owner) then
    raise exception 'Le compte % n''a pas de profil : connectez-vous une fois sur le site, puis relancez ce fichier.', c_owner_email;
  end if;

  delete from public.tournaments where id in (
    '00000000-0000-0000-0000-00000000b101', '00000000-0000-0000-0000-00000000b102',
    '00000000-0000-0000-0000-00000000b103', '00000000-0000-0000-0000-00000000b104', '00000000-0000-0000-0000-00000000b105');

  -- 1. FINISHED: football à 5, 16 teams, 4 pools of 4, 4 fields, 20 min + 10 min break, played 6 weeks ago.
  --    2 rounds: the pools, then a final phase: main bracket (2 first of each pool) and consolation bracket (the others), all played.
  perform pg_temp.seed_tournament('00000000-0000-0000-0000-00000000b101', 1, v_owner, 'coupe-du-compilateur', 'Coupe du Compilateur',
    'football-5', date_trunc('day', v_now) - interval '45 days' + interval '9 hours', 'Five du Campus', 16, 'done', true,
    '16 équipes en 4 poules de 4, tous contre tous, matchs de 20 minutes, 3 points la victoire et 1 le nul, puis une phase finale : 2 tours, 1 tour de poules et 1 tour d''élimination directe avec les 2 premiers de chaque poule en tableau principal et une consolante pour les autres équipes.',
    '{"pool_count": 4, "format": "round_robin", "break_minutes": 10,
      "rounds": {"count": 2, "list": [{"type": "pools"}, {"type": "knockout", "brackets": 2, "size": 8}]}}'::jsonb, 4, 4, 0, 16, 0, 0);
  perform pg_temp.seed_schedule('00000000-0000-0000-0000-00000000b101', date_trunc('day', v_now) - interval '45 days' + interval '9 hours', 20, 10);
  perform pg_temp.seed_play_ranked('00000000-0000-0000-0000-00000000b101');
  perform pg_temp.seed_bracket_played('00000000-0000-0000-0000-00000000b101', 20, 10);

  -- 2. RUNNING: basket 3x3, 12 teams, 3 pools of 4, 2 fields, 15 min + 5 min break, started 2 hours ago.
  --    2 rounds: the pools, then a bracket for the 2 first of each pool, planned from the start (teams to be determined).
  --    The first AI proposal is the chosen format: its settings are in the tournament rules, as after "Choisir ce format".
  perform pg_temp.seed_tournament('00000000-0000-0000-0000-00000000b102', 2, v_owner, 'tournoi-du-pull-request', 'Le Tournoi du Pull Request',
    'basketball-3x3', v_run_start, 'Playground du Serveur', 12, 'running', true,
    '3 poules de 4 équipes en tournoi toutes rondes puis une élimination directe : 2 tours, 1 tour de poules et 1 tour d''élimination directe. Le tableau s''adapte au nombre d''équipes : 8 équipes en quarts de finale (les 2 premiers de chaque poule et les 2 meilleurs troisièmes). Matchs de 15 minutes ou 21 points, 2 terrains, 5 minutes de pause entre les matchs.',
    '{"pool_count": 3, "format": "round_robin", "break_minutes": 5, "match_duration_minutes": 15, "scoring": {"points_to_win": 21},
      "rounds": {"count": 2, "list": [{"type": "pools"}, {"type": "knockout", "brackets": 1, "size": 8}]}}'::jsonb, 2, 3, 4, 12, 0, 0);
  perform pg_temp.seed_schedule('00000000-0000-0000-0000-00000000b102', v_run_start, 15, 5);
  perform pg_temp.seed_play('00000000-0000-0000-0000-00000000b102', 'basketball-3x3', 'live');
  perform pg_temp.seed_bracket('00000000-0000-0000-0000-00000000b102', 15, 5);
  perform pg_temp.seed_ai_choice('00000000-0000-0000-0000-00000000b102', v_owner);

  -- 3. OPEN: handball, registrations in progress (6 accepted, 1 pending, 1 waiting list), no pools nor schedule yet
  perform pg_temp.seed_tournament('00000000-0000-0000-0000-00000000b103', 3, v_owner, 'challenge-hand-over', 'Challenge Hand-Over',
    'handball', date_trunc('day', v_now) + interval '30 days' + interval '10 hours', 'Gymnase des Passerelles', 10, 'open', true,
    'Une seule poule de 8 équipes, tout le monde rencontre tout le monde. Matchs de 2 x 20 minutes, 15 minutes de pause.',
    '{"pool_count": 1, "format": "round_robin", "break_minutes": 15}'::jsonb, 2, 0, 8, 6, 1, 1);

  -- 4. DRAFT: badminton, private, nothing registered, only the wish for the format
  perform pg_temp.seed_tournament('00000000-0000-0000-0000-00000000b104', 4, v_owner, 'badminton-open-source', 'Badminton Open Source',
    'badminton', date_trunc('day', v_now) + interval '60 days' + interval '9 hours', 'Halle des Contributeurs', 12, 'draft', false,
    '4 poules de 3 équipes, 2 sets gagnants à 21 points, 10 minutes de pause entre les matchs, 3 terrains.',
    '{"pool_count": 4, "format": "round_robin", "break_minutes": 10}'::jsonb, 3, 0, 0, 0, 0, 0);

  -- 5. FINISHED: volleyball, 8 teams, 2 pools of 4, points of every set recorded (point-based tie-breakers work)
  perform pg_temp.seed_tournament('00000000-0000-0000-0000-00000000b105', 5, v_owner, 'volley-des-developpeurs', 'Volley des Développeurs',
    'volleyball', date_trunc('day', v_now) - interval '20 days' + interval '9 hours', 'Gymnase du Sprint', 8, 'done', true,
    '2 poules de 4 équipes, tous contre tous, 2 sets gagnants à 25 points (15 au set décisif), 3 points la victoire.',
    '{"pool_count": 2, "format": "round_robin", "break_minutes": 10}'::jsonb, 2, 2, 8, 8, 0, 0);
  perform pg_temp.seed_schedule('00000000-0000-0000-0000-00000000b105', date_trunc('day', v_now) - interval '20 days' + interval '9 hours', 30, 10);
  perform pg_temp.seed_play('00000000-0000-0000-0000-00000000b105', 'volleyball', 'all');

  raise notice 'Seed de démonstration créé pour % : 5 tournois (terminé, en cours, inscriptions ouvertes, brouillon, volley terminé).', c_owner_email;
end $$;
