-- 0023_final_phase.sql — final phase: direct-elimination brackets built from the pool standings.
--   * matches.stage: 'pool' (default, every existing match) or 'knockout'. A knockout match has a bracket (1 = main,
--     2 = consolation), a round (0 = first round of the bracket) and a slot (position of the match in its round) and no pool.
--   * a finished knockout match must have a winner (no draw).
--   * tournaments.finals_state: the seeds of each bracket, frozen when the bracket is created
--     ({"brackets": [{"seeds": [team uuid, ...]}, ...]}): later rounds are computed from it and from the results.
--   * generate_finals_round(): creates the matches of ONE round of the final phase in one transaction, all or nothing.
-- It runs with the caller's rights (security invoker): RLS and the field exclusion constraint still apply.

alter table public.matches
  add column stage text not null default 'pool' check (stage in ('pool', 'knockout')),
  add column bracket integer check (bracket in (1, 2)),
  add column round_no integer check (round_no >= 0),
  add column slot integer check (slot >= 0);

alter table public.matches add constraint matches_knockout_shape check (
  (stage = 'pool' and bracket is null and round_no is null and slot is null)
  or (stage = 'knockout' and bracket is not null and round_no is not null and slot is not null and pool_id is null)
);
create unique index matches_knockout_slot_uq on public.matches (tournament_id, bracket, round_no, slot) where stage = 'knockout';
alter table public.matches add constraint matches_knockout_decided check (
  stage = 'pool' or status <> 'done' or (score_a is not null and score_b is not null and score_a <> score_b)
);

alter table public.tournaments add column finals_state jsonb;
grant update (finals_state) on public.tournaments to authenticated;

create function public.generate_finals_round(p_tournament_id uuid, p_state jsonb, p_items jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_inserted integer;
  v_count integer;
begin
  if not public.is_tournament_organizer(p_tournament_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 200 then
    raise exception 'invalid_round' using errcode = '22023';
  end if;
  -- the pool stage must be over: nothing left to play or in progress
  if exists (select 1 from public.matches m where m.tournament_id = p_tournament_id and m.stage = 'pool' and m.status in ('scheduled', 'in_progress')) then
    raise exception 'pool_not_finished' using errcode = '23514';
  end if;
  v_count := jsonb_array_length(p_items);

  insert into public.matches (tournament_id, stage, bracket, round_no, slot, field_id, team_a, team_b, starts_at, ends_at)
  select p_tournament_id, 'knockout', i.bracket, i.round_no, i.slot, i.field_id, i.team_a, i.team_b, i.starts_at, i.ends_at
    from jsonb_to_recordset(p_items) as i(bracket integer, round_no integer, slot integer, field_id uuid, team_a uuid, team_b uuid, starts_at timestamptz, ends_at timestamptz);
  get diagnostics v_inserted = row_count;
  if v_inserted <> v_count then
    raise exception 'invalid_round' using errcode = '22023';
  end if;

  if p_state is not null then
    update public.tournaments set finals_state = p_state where id = p_tournament_id;
  end if;

  -- a team cannot play two matches at once (the field exclusion constraint has already checked the fields)
  if exists (
    select 1
      from public.matches m
      join public.matches o
        on o.tournament_id = m.tournament_id
       and o.id <> m.id
       and o.status <> 'cancelled' and o.forfeit_team_id is null
       and (o.team_a in (m.team_a, m.team_b) or o.team_b in (m.team_a, m.team_b))
       and tstzrange(o.starts_at, o.ends_at) && tstzrange(m.starts_at, m.ends_at)
     where m.tournament_id = p_tournament_id and m.stage = 'knockout'
  ) then
    raise exception 'team_overlap' using errcode = '23514';
  end if;
  return v_inserted;
end;
$$;

revoke all on function public.generate_finals_round(uuid, jsonb, jsonb) from public;
grant execute on function public.generate_finals_round(uuid, jsonb, jsonb) to authenticated;
