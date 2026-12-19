begin;

-- Application notifications may omit the attempt_id query parameter. The
-- authenticated provider payment ID can requeue only an already-bound order
-- in the same mode. The worker still verifies seller, attempt, amount and
-- payment state from Mercado Pago before making changes to the ledger.
create function public.actv_queue_bound_mp_direct_notice(p_payment_id text,p_live_mode boolean)
returns boolean language sql security definer set search_path='' as $$
  with queued as (
    update actv_payments.mercadopago_attempts a set
      notice_payment_id=p_payment_id,notice_version=a.notice_version+1,checked_at=null
    from actv_payments.orders o
    where a.payment_id=p_payment_id and o.id=a.order_id and o.mercadopago_direct
      and o.live_mode=p_live_mode
    returning a.id
  )
  select exists(select 1 from queued)
$$;

revoke all on function public.actv_queue_bound_mp_direct_notice(text,boolean) from public,anon,authenticated;
grant execute on function public.actv_queue_bound_mp_direct_notice(text,boolean) to service_role;

notify pgrst,'reload schema';
commit;
