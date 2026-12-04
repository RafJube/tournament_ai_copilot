-- 0027_replace_placeholder.sql — a registered team takes the place of an empty team (migration 0026): it gets its pool, its position in
-- the pool and its matches; the empty team disappears. One transaction, with the caller's rights (RLS and the guards still apply).
-- Refused when a match of the empty team has started, or when the team is already in a pool.
create function public.replace_placeholder(p_tournament_id uuid, p_placeholder_id uuid, p_team_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_pool uuid;
  v_position integer;
begin
  if not public.is_tournament_organizer(p_tournament_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select pool_id, pool_position into v_pool, v_position
    from public.teams where id = p_placeholder_id and tournament_id = p_tournament_id and is_placeholder;
  if not found then
    raise exception 'invalid_replacement' using errcode = '22023';
  end if;
  if not exists (select 1 from public.teams where id = p_team_id and tournament_id = p_tournament_id and not is_placeholder and pool_id is null and status <> 'rejected' and status <> 'withdrawn') then
    raise exception 'invalid_replacement' using errcode = '22023';
  end if;
  if exists (select 1 from public.matches m where m.tournament_id = p_tournament_id and m.status in ('in_progress', 'done') and p_placeholder_id in (m.team_a, m.team_b)) then
    raise exception 'matches_started' using errcode = '23514';
  end if;

  -- the empty team leaves the pool first (its place is then free), the real one is accepted and takes it
  update public.teams set pool_id = null, pool_position = null where id = p_placeholder_id;
  update public.matches set team_a = p_team_id where tournament_id = p_tournament_id and team_a = p_placeholder_id;
  update public.matches set team_b = p_team_id where tournament_id = p_tournament_id and team_b = p_placeholder_id;
  delete from public.teams where id = p_placeholder_id;
  update public.teams set status = 'accepted', pool_id = v_pool, pool_position = v_position where id = p_team_id;
end;
$$;
