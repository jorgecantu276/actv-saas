begin;
-- The worker polls known refunds only. An unknown ID always needs human
-- matching or a confirmed local non-dispatch decision. No provider POST.
create function public.actv_claim_mp_known_refund()
returns jsonb language sql security definer set search_path='' as $$
  with due as (
    select r.id from actv_payments.participant_refund_requests r
    join actv_payments.orders o on o.id=r.order_id
    join actv_payments.captures c on c.order_id=o.id and c.provider_payment_id=o.mercadopago_payment_id
      and c.live_mode=o.live_mode and c.amount=o.amount and c.currency=o.currency
    join actv_payments.mercadopago_attempts a on a.order_id=o.id and a.payment_id=o.mercadopago_payment_id
    where not o.live_mode and o.mercadopago_direct and o.channel='online'
      and r.status in ('requested','pending','requires_action') and r.provider_refund_id is not null
      and r.recovery_after<=now()
    order by r.recovery_after,r.id limit 1 for update of r skip locked
  ), claimed as (
    update actv_payments.participant_refund_requests r
      set recovery_attempts=least(24,r.recovery_attempts+1),
          recovery_after=now()+make_interval(mins=>least(60,2*(r.recovery_attempts+1)))
      from due where r.id=due.id returning r.*
  )
  select to_jsonb(r)||jsonb_build_object(
    'duplicate',false,'attempt_id',a.id,'payment_id',a.payment_id,
    'collector',o.mercadopago_collector_id,'captured',c.amount
  )
  from claimed r join actv_payments.orders o on o.id=r.order_id
  join actv_payments.captures c on c.order_id=o.id
  join actv_payments.mercadopago_attempts a on a.order_id=o.id and a.payment_id=o.mercadopago_payment_id
$$;

revoke all on function public.actv_claim_mp_known_refund() from public,anon,authenticated;
grant execute on function public.actv_claim_mp_known_refund() to service_role;
notify pgrst,'reload schema';
commit;
