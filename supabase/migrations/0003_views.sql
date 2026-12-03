-- 0003_views.sql — public read models and realtime.

-- Public teams: accepted teams of public tournaments, WITHOUT personal data (no contact_email, no manager_id).
-- Intentionally runs with the view owner's rights (security_invoker = false) to bypass RLS on teams;
-- the WHERE clause is the access control. Used by anonymous visitors and by the n8n public-data API.
create view public.public_teams
with (security_invoker = false) as
select t.id, t.tournament_id, t.pool_id, t.name
from public.teams t
join public.tournaments tr on tr.id = t.tournament_id
where tr.is_public and t.status = 'accepted';

grant select on public.public_teams to anon, authenticated;

-- Realtime: schedule changes are pushed to clients (Realtime applies RLS to what each client receives).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.matches;
  end if;
end;
$$;
