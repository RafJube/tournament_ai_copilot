-- 0013_desired_end_time.sql — optional DESIRED END of a tournament (date and time, venue time stored as an instant).
-- It is a wish, not a constraint of the database: it feeds the AI format proposals (time budget = end - start) and a
-- warning when the planned schedule ends later. NULL = no wish.
alter table public.tournaments add column ends_at timestamptz;
alter table public.tournaments add constraint tournaments_ends_after_start check (ends_at is null or ends_at > starts_at);
grant update (ends_at) on public.tournaments to authenticated;
