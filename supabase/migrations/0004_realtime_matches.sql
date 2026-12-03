-- 0004_realtime_matches.sql — make DELETE events carry the whole old row.
-- Realtime filters (tournament_id=eq.…) cannot match a DELETE event unless the old row is fully logged;
-- without this, "delete schedule" would not reach the public page live.
alter table public.matches replica identity full;
