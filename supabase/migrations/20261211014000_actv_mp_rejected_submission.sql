begin;

create function public.actv_reject_mp_submission(p_attempt_id uuid, p_live_mode boolean)
returns boolean
language plpgsql security definer set search_path='' as $$
begin
  -- Use the same lock order as reconciliation. A provider notice takes precedence.
  perform 1 from actv_payments.orders o
    where o.id=(select a.order_id from actv_payments.mercadopago_attempts a where a.id=p_attempt_id)
      and o.mercadopago_direct and o.live_mode=p_live_mode and o.state='pending'
    for update;
  if not found then return false; end if;

  update actv_payments.mercadopago_attempts
    set state='rejected', checked_at=now()
    where id=p_attempt_id and state='processing' and payment_id is null
      and notice_payment_id is null and notice_version=0;
  return found;
end $$;

revoke all on function public.actv_reject_mp_submission(uuid,boolean) from public,anon,authenticated;
grant execute on function public.actv_reject_mp_submission(uuid,boolean) to service_role;

commit;
