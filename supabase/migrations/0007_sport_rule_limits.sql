-- 0007_sport_rule_limits.sql — general rules per sport, managed by the platform admin.
-- `default_rules` (existing) = the starting values of a sport; `rule_limits` (new) = the allowed range of each
-- setting, e.g. {"match_duration_minutes": {"min": 20, "max": 90}, "scoring.sets_to_win": {"min": 1, "max": 3}}.
-- Limits bound what the future AI "format proposals" step may suggest (checked by src/domain/sportLimits.ts).

alter table public.disciplines add column rule_limits jsonb not null default '{}'::jsonb;

alter table public.disciplines
  add constraint disciplines_name_len check (char_length(name) between 1 and 80),
  add constraint disciplines_default_rules_object check (jsonb_typeof(default_rules) = 'object'),
  add constraint disciplines_rule_limits_object check (jsonb_typeof(rule_limits) = 'object'),
  add constraint disciplines_rules_size check (octet_length(default_rules::text) <= 4000 and octet_length(rule_limits::text) <= 4000),
  -- without a match duration the schedule generator cannot work (see resolveRules)
  -- coalesce: a missing key gives NULL, and a NULL check result would silently pass
  add constraint disciplines_match_duration check (coalesce((default_rules ->> 'match_duration_minutes') ~ '^[1-9][0-9]*$', false));

-- The slug is the sport's stable identifier: immutable for API users (admins edit name and rules only).
revoke update on public.disciplines from authenticated;
grant update (name, default_rules, rule_limits) on public.disciplines to authenticated;
-- (insert / delete grants and the admin-only RLS policy from 0002 are unchanged)
