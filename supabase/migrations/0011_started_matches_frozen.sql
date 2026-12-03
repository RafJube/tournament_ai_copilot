-- 0011_started_matches_frozen.sql — a match that is in progress or finished can no longer be changed.
-- Until now only some screens refused it; this makes it a rule of the database, whatever the way in.
--
-- Frozen once in_progress or done: the two teams, the pool, the field, the start and the end.
-- Allowed: the scores (they are filled in while the match is played) and the move in_progress -> done.
-- Not allowed: going back (done or in_progress -> scheduled), or cancelling a started or finished match.
-- Not affected: direct database access (maintenance, auth.uid() is null) and deleting a whole tournament
-- (its matches are deleted, not updated). Everyone else is covered, the platform admin included.
-- Side effect: deleting a field or a pool used by a started or finished match is refused (the foreign key would
-- have to clear the match's field or pool, which is a change).

create function public.matches_guard_started()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is null then
    return new; -- maintenance
  end if;
  if old.status in ('in_progress', 'done') then
    if new.team_a is distinct from old.team_a
       or new.team_b is distinct from old.team_b
       or new.pool_id is distinct from old.pool_id
       or new.field_id is distinct from old.field_id
       or new.starts_at is distinct from old.starts_at
       or new.ends_at is distinct from old.ends_at
       or (new.status is distinct from old.status and not (old.status = 'in_progress' and new.status = 'done')) then
      raise exception 'match_started' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

create trigger matches_guard_started_trg
  before update on public.matches
  for each row execute function public.matches_guard_started();
