-- 0012_set_scores.sql — points of each set for sports scored in sets (volleyball, badminton...).
-- matches.score_a / score_b keep the SETS WON; set_scores keeps the detail [[25,20],[18,25],[15,12]] (team A first).
-- It is optional (NULL = not recorded); what a sport requires is declared in its definition
-- (disciplines.default_rules.scoring.track_set_points), checked by the application.
-- The database only guarantees the data is coherent: well-formed sets, no tied set, and the number of sets won by
-- each side equals score_a / score_b.

alter table public.matches add column set_scores jsonb;

create function public.set_scores_valid(p_sets jsonb, p_a integer, p_b integer)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  e jsonb;
  x numeric;
  y numeric;
  won_a integer := 0;
  won_b integer := 0;
begin
  if p_sets is null then
    return true;
  end if;
  if jsonb_typeof(p_sets) <> 'array' or jsonb_array_length(p_sets) not between 1 and 9 then
    return false;
  end if;
  if p_a is null or p_b is null then
    return false;
  end if;
  for e in select * from jsonb_array_elements(p_sets) loop
    if jsonb_typeof(e) <> 'array' or jsonb_array_length(e) <> 2
       or jsonb_typeof(e -> 0) <> 'number' or jsonb_typeof(e -> 1) <> 'number' then
      return false;
    end if;
    x := (e ->> 0)::numeric;
    y := (e ->> 1)::numeric;
    if x < 0 or y < 0 or x <> trunc(x) or y <> trunc(y) or x > 999 or y > 999 or x = y then
      return false;
    end if;
    if x > y then won_a := won_a + 1; else won_b := won_b + 1; end if;
  end loop;
  return won_a = p_a and won_b = p_b;
end;
$$;

alter table public.matches
  add constraint matches_set_scores_valid check (public.set_scores_valid(set_scores, score_a, score_b));
