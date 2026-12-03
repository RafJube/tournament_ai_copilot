-- seed_tournament.sql — LOCAL / DEV ONLY. Safe to re-run: it REPLACES the demo tournament
-- (id ...b001) and everything attached to it (pools, fields, teams, matches, memberships).
-- Demo accounts (seed_accounts.sql) are not touched; if they do not exist, the links to them are simply left empty.
--
-- Demo data: 16 teams in 4 pools of 4, 4 fields, 24 round-robin matches (45 min, one per hour on each pool's field).

insert into public.disciplines (id, slug, name, default_rules) values (
  '00000000-0000-0000-0000-00000000d001', 'volleyball', 'Volleyball',
  '{
    "match_duration_minutes": 45,
    "break_minutes": 15,
    "scoring": {"type": "sets", "sets_to_win": 2, "points_per_set": 25, "points_last_set": 15},
    "standings": {"win": 3, "draw": 0, "loss": 0, "tiebreakers": ["head_to_head", "set_difference", "point_difference"]}
  }'::jsonb
) on conflict (id) do nothing;

delete from public.tournaments where id = '00000000-0000-0000-0000-00000000b001';

insert into public.tournaments (id, slug, name, discipline_id, starts_at, venue, capacity, rules, status, is_public, created_by)
values (
  '00000000-0000-0000-0000-00000000b001', 'le-hackathon-du-filet', 'Le Hackathon du Filet',
  '00000000-0000-0000-0000-00000000d001', '2027-06-12 09:00:00+02', 'Gymnase municipal', 20,
  '{"pool_count": 4, "format": "round_robin"}'::jsonb, 'open', true,
  (select id from public.profiles where id = '00000000-0000-0000-0000-00000000a001')
);

insert into public.tournament_members (tournament_id, user_id, role)
select '00000000-0000-0000-0000-00000000b001', id, 'organizer'
from public.profiles where id = '00000000-0000-0000-0000-00000000a002';

insert into public.pools (id, tournament_id, name, position)
select ('00000000-0000-0000-0000-00000000c00' || n)::uuid, '00000000-0000-0000-0000-00000000b001', 'Poule ' || chr(64 + n), n
from generate_series(1, 4) as n;

insert into public.fields (id, tournament_id, name)
select ('00000000-0000-0000-0000-00000000f00' || n)::uuid, '00000000-0000-0000-0000-00000000b001', 'Terrain ' || n
from generate_series(1, 4) as n;

-- 16 accepted teams, dealt into the 4 pools in order (team n goes to pool ((n-1) mod 4) + 1), like assignPools().
-- Team 1 belongs to the demo team manager account when it exists.
do $$
declare
  v_names constant text[] := array[
    'Les Block-Chaînes', 'Ace as a Service', 'Les Passeurs de Paquets', 'Les Libéros Linux',
    'Attaque DDoS', 'Git Push --Force', 'Les 404 Introuvables', 'Les Débogueurs Anonymes',
    'Ctrl+Alt+Smash', 'Les Pare-Feu Percés', 'Les Smash-Cookies', 'Les Mots de Passe 123456',
    'Les Lag Spikes', 'Le Cloud Hybride', 'Les Zéros et les Uns', 'Wi-Fi Faible, Smash Fort'
  ];
  n int;
begin
  for n in 1 .. array_length(v_names, 1) loop
    insert into public.teams (id, tournament_id, pool_id, manager_id, name, contact_email, status)
    values (
      ('00000000-0000-0000-0000-0000000e' || lpad(n::text, 4, '0'))::uuid,
      '00000000-0000-0000-0000-00000000b001',
      ('00000000-0000-0000-0000-00000000c00' || (((n - 1) % 4) + 1))::uuid,
      case when n = 1 then (select id from public.profiles where id = '00000000-0000-0000-0000-00000000a003') end,
      v_names[n],
      'equipe' || n || '@demo.test',
      'accepted'
    );
  end loop;
end
$$;

-- Round-robin inside each pool (4 teams = 6 matches), played one after the other on the pool's field.
-- Order of pairs (member indexes): (1,2) (3,4) (1,3) (2,4) (1,4) (2,3) -> nobody plays twice in a row.
do $$
declare
  v_pairs constant int[][] := array[[1,2],[3,4],[1,3],[2,4],[1,4],[2,3]];
  p int;
  k int;
  v_a int;
  v_b int;
begin
  for p in 0 .. 3 loop
    for k in 1 .. array_length(v_pairs, 1) loop
      v_a := p + 1 + (v_pairs[k][1] - 1) * 4;
      v_b := p + 1 + (v_pairs[k][2] - 1) * 4;
      insert into public.matches (tournament_id, pool_id, field_id, team_a, team_b, starts_at, ends_at)
      values (
        '00000000-0000-0000-0000-00000000b001',
        ('00000000-0000-0000-0000-00000000c00' || (p + 1))::uuid,
        ('00000000-0000-0000-0000-00000000f00' || (p + 1))::uuid,
        ('00000000-0000-0000-0000-0000000e' || lpad(v_a::text, 4, '0'))::uuid,
        ('00000000-0000-0000-0000-0000000e' || lpad(v_b::text, 4, '0'))::uuid,
        timestamptz '2027-06-12 09:00:00+02' + (k - 1) * interval '1 hour',
        timestamptz '2027-06-12 09:45:00+02' + (k - 1) * interval '1 hour'
      );
    end loop;
  end loop;
end
$$;
