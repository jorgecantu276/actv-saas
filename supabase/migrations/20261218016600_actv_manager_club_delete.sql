begin;

-- Preserve the legacy ACTV rule: directory staff can create/edit clubs,
-- while only active administrators may remove a club from the directory.
create or replace function public.actv_delete_club(p_club_id bigint) returns boolean
language plpgsql security definer set search_path='' as $$ begin
  perform pg_advisory_xact_lock(20261126,12100);
  if not coalesce(public.actv_is_payment_manager(),false) then raise insufficient_privilege; end if;
  delete from public.clubes where id=p_club_id;
  if not found then raise exception 'Club no disponible' using errcode='P0002'; end if;
  return true;
end $$;
notify pgrst,'reload schema';
commit;
