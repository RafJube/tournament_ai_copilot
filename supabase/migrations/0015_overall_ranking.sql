-- 0015_overall_ranking.sql — choice of the organizer: show (or not) an OVERALL ranking of the whole tournament on
-- the public page, in addition to the ranking of each pool. Off by default.
alter table public.tournaments add column show_overall_ranking boolean not null default false;
grant update (show_overall_ranking) on public.tournaments to authenticated;
