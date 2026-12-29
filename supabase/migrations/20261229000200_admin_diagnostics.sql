begin;

-- Keep the existing desktop lookup and submit function on the same permission source.
alter table public.testers rename to tester_grants;
create view public.testers with (security_invoker = true) as
  select user_id from public.tester_grants
  union
  select auth.uid() where public.is_admin();
revoke all on public.testers from public, anon, authenticated;
grant select on public.testers to authenticated;

-- An admin can submit without an explicit tester grant.
alter table public.integration_events
  drop constraint integration_events_user_id_fkey,
  add constraint integration_events_user_id_fkey foreign key (user_id)
    references auth.users(id) on delete cascade;

create function public.clear_revoked_diagnostics() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select from public.tester_grants where user_id = old.user_id)
    and not exists (select from public.admins where user_id = old.user_id) then
    delete from public.integration_events where user_id = old.user_id;
  end if;
  return null;
end;
$$;
revoke all on function public.clear_revoked_diagnostics() from public, anon, authenticated;
create trigger clear_tester_diagnostics after delete or update of user_id on public.tester_grants
  for each row execute function public.clear_revoked_diagnostics();
create trigger clear_admin_diagnostics after delete or update of user_id on public.admins
  for each row execute function public.clear_revoked_diagnostics();

notify pgrst, 'reload schema';
commit;
