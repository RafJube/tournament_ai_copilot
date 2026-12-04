-- 0028_organizer_deletes_draft.sql — an organizer may delete a tournament that is still a DRAFT (nothing is public, nothing was played);
-- any other tournament can only be deleted by a platform admin (unchanged).
drop policy tournaments_delete on public.tournaments;
create policy tournaments_delete on public.tournaments for delete to authenticated
  using (public.is_platform_admin() or (status = 'draft' and public.is_tournament_organizer(id)));
