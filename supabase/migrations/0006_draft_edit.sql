-- 0006_draft_edit.sql — while a tournament is a DRAFT its organizer can change every parameter, sport included.
-- Outside the draft status the sport stays locked (teams and schedule depend on it).
-- Slug (public address) and created_by stay immutable for API users (see 0005).

grant update (discipline_id) on public.tournaments to authenticated;

create function public.tournaments_guard_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_accepted integer;
begin
  -- sport: draft only (platform admin and direct DB access are privileged)
  if new.discipline_id is distinct from old.discipline_id
     and auth.uid() is not null and not public.is_platform_admin()
     and old.status <> 'draft' then
    raise exception 'forbidden_change' using errcode = '42501';
  end if;

  -- the capacity can never go below the number of teams already accepted (applies to everyone)
  if new.capacity is not null and new.capacity is distinct from old.capacity then
    select count(*) into v_accepted
    from public.teams x where x.tournament_id = new.id and x.status = 'accepted';
    if v_accepted > new.capacity then
      raise exception 'capacity_below_accepted' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

create trigger tournaments_guard_update_trg
  before update on public.tournaments
  for each row execute function public.tournaments_guard_update();
