-- seed_disciplines.sql — the list of sports offered when an organizer creates a tournament.
-- Reference data (no personal data, no passwords): safe to run on any environment, re-runnable.
-- Managed by the platform admin (SQL for now). `default_rules` are INDICATIVE starting values, not federation rules:
-- adjust them. They bound what the future AI "format proposals" step may suggest.
-- Required key: match_duration_minutes (see src/domain/rules.ts). `scoring` is open.
--
-- Fixed ids keep this file compatible with seed_tournament.sql (which also inserts volleyball with id d001).

insert into public.disciplines (id, slug, name, default_rules) values
  ('00000000-0000-0000-0000-00000000d001', 'volleyball', 'Volleyball', '{
    "match_duration_minutes": 45, "break_minutes": 15,
    "scoring": {"type": "sets", "sets_to_win": 2, "points_per_set": 25, "points_last_set": 15, "track_set_points": true},
    "standings": {"win": 3, "draw": 0, "loss": 0, "tiebreakers": ["head_to_head", "set_difference", "point_difference"], "overall_ranking": ["points", "set_difference", "point_difference"]}
  }'::jsonb),
  ('00000000-0000-0000-0000-00000000d002', 'football-5', 'Football à 5', '{
    "match_duration_minutes": 20, "break_minutes": 10,
    "scoring": {"type": "score"},
    "standings": {"win": 3, "draw": 1, "loss": 0, "tiebreakers": ["head_to_head", "goal_difference", "goals_for"], "overall_ranking": ["points", "difference"]}
  }'::jsonb),
  ('00000000-0000-0000-0000-00000000d003', 'handball', 'Handball', '{
    "match_duration_minutes": 40, "break_minutes": 10,
    "scoring": {"type": "score"},
    "standings": {"win": 3, "draw": 1, "loss": 0, "tiebreakers": ["head_to_head", "goal_difference", "goals_for"], "overall_ranking": ["points", "difference"]}
  }'::jsonb),
  ('00000000-0000-0000-0000-00000000d004', 'basketball-3x3', 'Basket 3x3', '{
    "match_duration_minutes": 15, "break_minutes": 5,
    "scoring": {"type": "score", "points_to_win": 21},
    "standings": {"win": 2, "draw": 0, "loss": 1, "tiebreakers": ["head_to_head", "point_difference", "points_for"], "overall_ranking": ["points", "difference"]}
  }'::jsonb),
  ('00000000-0000-0000-0000-00000000d005', 'badminton', 'Badminton', '{
    "match_duration_minutes": 30, "break_minutes": 10,
    "scoring": {"type": "sets", "sets_to_win": 2, "points_per_set": 21, "track_set_points": true},
    "standings": {"win": 2, "draw": 0, "loss": 0, "tiebreakers": ["head_to_head", "set_difference", "point_difference"], "overall_ranking": ["points", "set_difference", "point_difference"]}
  }'::jsonb)
on conflict (id) do nothing;

-- Indicative allowed ranges (see migration 0007). Only applied while a sport has no limits yet, so limits
-- edited by the admin are never overwritten when this file is re-run.
update public.disciplines set rule_limits = '{
  "match_duration_minutes": {"min": 20, "max": 90}, "break_minutes": {"min": 5, "max": 60}, "pool_count": {"min": 1, "max": 8},
  "scoring.sets_to_win": {"min": 1, "max": 3}, "scoring.points_per_set": {"min": 15, "max": 25}
}'::jsonb where id = '00000000-0000-0000-0000-00000000d001' and rule_limits = '{}'::jsonb;

update public.disciplines set rule_limits = '{
  "match_duration_minutes": {"min": 10, "max": 40}, "break_minutes": {"min": 5, "max": 30}, "pool_count": {"min": 1, "max": 8}
}'::jsonb where id = '00000000-0000-0000-0000-00000000d002' and rule_limits = '{}'::jsonb;

update public.disciplines set rule_limits = '{
  "match_duration_minutes": {"min": 20, "max": 60}, "break_minutes": {"min": 5, "max": 30}, "pool_count": {"min": 1, "max": 8}
}'::jsonb where id = '00000000-0000-0000-0000-00000000d003' and rule_limits = '{}'::jsonb;

update public.disciplines set rule_limits = '{
  "match_duration_minutes": {"min": 10, "max": 30}, "break_minutes": {"min": 0, "max": 20}, "pool_count": {"min": 1, "max": 8},
  "scoring.points_to_win": {"min": 11, "max": 21}
}'::jsonb where id = '00000000-0000-0000-0000-00000000d004' and rule_limits = '{}'::jsonb;

update public.disciplines set rule_limits = '{
  "match_duration_minutes": {"min": 15, "max": 60}, "break_minutes": {"min": 5, "max": 30}, "pool_count": {"min": 1, "max": 8},
  "scoring.sets_to_win": {"min": 1, "max": 3}, "scoring.points_per_set": {"min": 11, "max": 21}
}'::jsonb where id = '00000000-0000-0000-0000-00000000d005' and rule_limits = '{}'::jsonb;

-- sets sports declare that the points of each set are recorded (needed by their point-based tie-breakers).
-- For databases seeded before migration 0012: set it only where it is not declared yet.
update public.disciplines
   set default_rules = jsonb_set(default_rules, '{scoring,track_set_points}', 'true'::jsonb)
 where id in ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d005')
   and default_rules #> '{scoring,track_set_points}' is null;

-- overall ranking of a whole tournament (organizer's option): order of the criteria, set per sport.
-- For databases seeded before: set it only where it is not declared yet.
update public.disciplines
   set default_rules = jsonb_set(default_rules, '{standings,overall_ranking}', '["points", "difference"]'::jsonb)
 where id in ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000d003',
              '00000000-0000-0000-0000-00000000d004', '00000000-0000-0000-0000-00000000d005')
   and default_rules #> '{standings,overall_ranking}' is null;

-- sets sports (volleyball, badminton): overall ranking by points, then set difference, then points-of-the-sets
-- difference. Only where the sport still has the former default (an admin's own choice is kept).
update public.disciplines
   set default_rules = jsonb_set(default_rules, '{standings,overall_ranking}', '["points", "set_difference", "point_difference"]'::jsonb)
 where id in ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d005')
   and default_rules #> '{standings,overall_ranking}' = '["points", "difference"]'::jsonb;
