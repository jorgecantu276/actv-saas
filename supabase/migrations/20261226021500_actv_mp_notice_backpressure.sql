begin;

-- One pending refresh per payment. A delivery during a lookup advances
-- the version once so that the old response cannot consume it. Keep the
-- original retry deadline and the 15-second claim window on redelivery.
-- A different authenticated reference still wakes the binding check.
create or replace function public.actv_record_mp_direct_notice(p_attempt_id uuid,p_payment_id text,p_live_mode boolean,
  p_challenge_url text default null,p_challenge_request text default null) returns boolean
language sql security definer set search_path='' as $$
  with queued as (
    update actv_payments.mercadopago_attempts a set notice_payment_id=p_payment_id,
      notice_version=a.notice_version + case
        when a.notice_payment_id=p_payment_id and a.checked_at is null then 0 else 1 end,
      retry_after=case when a.notice_payment_id=p_payment_id then
        greatest(a.retry_after,a.checked_at+interval '15 seconds') end,
      checked_at=null,
      challenge_url=coalesce(p_challenge_url,a.challenge_url),
      challenge_request=coalesce(p_challenge_request,a.challenge_request)
    from actv_payments.orders o where a.id=p_attempt_id and o.id=a.order_id and o.live_mode=p_live_mode
      and (a.payment_id is null or a.payment_id=p_payment_id) returning a.id
  ) select exists(select 1 from queued)
$$;

create or replace function public.actv_queue_bound_mp_direct_notice(p_payment_id text,p_live_mode boolean)
returns boolean language sql security definer set search_path='' as $$
  with queued as (
    update actv_payments.mercadopago_attempts a set
      notice_payment_id=p_payment_id,notice_version=a.notice_version + case
        when a.notice_payment_id=p_payment_id and a.checked_at is null then 0 else 1 end,
      retry_after=case when a.notice_payment_id=p_payment_id then
        greatest(a.retry_after,a.checked_at+interval '15 seconds') end,
      checked_at=null
    from actv_payments.orders o
    where a.payment_id=p_payment_id and o.id=a.order_id and o.mercadopago_direct
      and o.live_mode=p_live_mode
    returning a.id
  )
  select exists(select 1 from queued)
$$;

create or replace function public.actv_claim_mp_direct(p_order_id uuid,p_live_mode boolean) returns jsonb
language sql security definer set search_path='' as $$
  with due as (
    select a.id from actv_payments.mercadopago_attempts a join actv_payments.orders o on o.id=a.order_id
    where o.live_mode=p_live_mode and (p_order_id is null or o.id=p_order_id)
      and (a.state in ('processing','action_required') or a.notice_payment_id is not null)
      and not actv_payments.mp_attempt_unsubmitted(a)
      and (a.checked_at is null or a.checked_at<now()-interval '15 seconds')
      and (a.retry_after is null or a.retry_after<=now())
    order by a.checked_at nulls first,a.created_at limit 1 for update of a skip locked
  ), claimed as (
    update actv_payments.mercadopago_attempts a set checked_at=now() from due where a.id=due.id returning a.*
  ) select to_jsonb(claimed) || jsonb_build_object('order',actv_payments.mp_direct_order(order_id)) from claimed
$$;

notify pgrst,'reload schema';
commit;
