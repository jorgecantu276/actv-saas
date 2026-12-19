begin;

-- The visible role comes from the same staff registry as the permission
-- predicates. A retained profile may contain a historic or stale role label.
create or replace function public.actv_operations_context() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null then raise insufficient_privilege; end if;
  return jsonb_build_object('user_id',auth.uid(),'staff',actv_payments.role(auth.uid()) is not null,
    'manager',actv_payments.is_manager(auth.uid()),'organizer',exists(select 1 from actv_payments.members where user_id=auth.uid()),
    'can_create_event',actv_payments.is_manager(auth.uid()) or exists(select 1 from actv_payments.members where user_id=auth.uid()),
    'assignment_required',exists(select from actv_payments.staff s where s.user_id=auth.uid() and s.active and s.role in ('cashier','moderator') and not (s.role='cashier' and s.all_events) and not exists(select from actv_payments.staff_events a where a.user_id=s.user_id)),
    'staff_label',(select case when s.role='manager' then 'Administrador' when s.role='moderator' then 'Moderador'
      when s.role='cashier' and s.all_events then 'PDV ACTV' when s.role='cashier' then 'Cajero' end
      from actv_payments.staff s where s.user_id=auth.uid() and s.active));
end $$;

notify pgrst,'reload schema';
commit;
