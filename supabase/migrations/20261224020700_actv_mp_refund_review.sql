begin;

create or replace function public.actv_mp_attempt_state(p_order_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('state',a.state,'challenge_url',case when a.last_lookup_error is null and a.notice_payment_id is null then a.challenge_url end,
    'challenge_request',case when a.last_lookup_error is null and a.notice_payment_id is null then a.challenge_request end,
    'dispatch_available',actv_payments.mp_attempt_unsubmitted(a),
    'notice_pending',exists(select from actv_payments.mercadopago_attempts n where n.order_id=p_order_id and n.notice_payment_id is not null))
  from actv_payments.mercadopago_attempts a where order_id=p_order_id order by created_at desc,id desc limit 1
$$;

-- A manual recovery attributes an existing movement to a specific request.
-- Keep the operator and immutable scope alongside the first successful binding.
create table actv_payments.mp_refund_review (
  request_id uuid primary key,
  order_id uuid not null references actv_payments.orders(id),
  attempt_id uuid not null references actv_payments.mercadopago_attempts(id),
  payment_id text not null,
  provider_refund_id text not null,
  amount bigint not null check(amount>0),
  item_ids uuid[] not null,
  operator_id uuid not null,
  support_case text not null check(support_case ~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{5,79}$'),
  provider_created_at timestamptz not null,
  reviewed_at timestamptz not null default clock_timestamp(),
  unique(payment_id,provider_refund_id)
);
alter table actv_payments.mp_refund_review enable row level security;
revoke all on actv_payments.mp_refund_review from public,anon,authenticated,service_role;

-- Keep legacy Edge clients and the scheduled poller on replay-only access.
-- New provider POST acknowledgements use a separate, bounded dispatch path.
alter function public.actv_record_mp_scoped_refund(uuid,uuid,text,text) set schema actv_payments;
revoke all on function actv_payments.actv_record_mp_scoped_refund(uuid,uuid,text,text) from public,anon,authenticated,service_role;

create function public.actv_record_mp_scoped_refund(p_request uuid,p_attempt uuid,p_refund text,p_status text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
  if not exists(select from actv_payments.mercadopago_attempts a
      join actv_payments.orders o on o.id=a.order_id where a.id=p_attempt and (
        (a.payment_id=o.mercadopago_payment_id and exists(select from actv_payments.participant_refund_requests
          where id=p_request and order_id=o.id and provider_refund_id=p_refund))
        or (a.payment_id<>o.mercadopago_payment_id and exists(select from actv_payments.mp_duplicate_refunds
          where id=p_request and attempt_id=a.id and provider_refund_id=p_refund))))
    then raise check_violation; end if;
  return actv_payments.actv_record_mp_scoped_refund(p_request,p_attempt,p_refund,p_status);
end $$;

create function public.actv_record_mp_dispatch_result(p_request uuid,p_attempt uuid,p_refund text,p_status text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
  if not exists(select from actv_payments.mercadopago_attempts a
    join actv_payments.orders o on o.id=a.order_id where a.id=p_attempt and (
      (a.payment_id=o.mercadopago_payment_id and exists(select from actv_payments.participant_refund_requests
        where id=p_request and order_id=o.id and mp_dispatch_claimed_at is not null
          and requested_at between clock_timestamp()-interval '16 minutes' and clock_timestamp()))
      or (a.payment_id<>o.mercadopago_payment_id and exists(select from actv_payments.mp_duplicate_refunds
        where id=p_request and attempt_id=a.id and requested_at between clock_timestamp()-interval '16 minutes' and clock_timestamp()))))
    then raise check_violation; end if;
  return actv_payments.actv_record_mp_scoped_refund(p_request,p_attempt,p_refund,p_status);
end $$;
revoke all on function public.actv_record_mp_scoped_refund(uuid,uuid,text,text),
  public.actv_record_mp_dispatch_result(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.actv_record_mp_scoped_refund(uuid,uuid,text,text),
  public.actv_record_mp_dispatch_result(uuid,uuid,text,text) to service_role;

create function public.actv_bind_mp_reviewed_refund(p_operator uuid,p_order uuid,p_request uuid,p_attempt uuid,
  p_payment text,p_refund text,p_amount bigint,p_items uuid[],p_created timestamptz,p_case text,p_status text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o actv_payments.orders; a actv_payments.mercadopago_attempts; r actv_payments.participant_refund_requests;
  d actv_payments.mp_duplicate_refunds; requested timestamptz; prior text; result jsonb;
begin
  perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
  if not actv_payments.is_manager(p_operator) then raise insufficient_privilege; end if;
  select * into strict o from actv_payments.orders where id=p_order and mercadopago_direct and not live_mode
    and channel='online' and currency='mxn' for update;
  select * into strict a from actv_payments.mercadopago_attempts where id=p_attempt and order_id=o.id
    and payment_id=p_payment for update;
  if p_payment is null or p_refund is null or p_refund !~ '^[1-9][0-9]{0,18}$'
    or p_case is null or p_case !~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{5,79}$'
    or p_status is null or p_status not in ('pending','succeeded')
    or not exists(select from actv_payments.captures where order_id=o.id and not live_mode
      and provider_payment_id=o.mercadopago_payment_id and currency=o.currency and amount=o.amount)
    then raise check_violation; end if;

  if a.payment_id=o.mercadopago_payment_id then
    select * into strict r from actv_payments.participant_refund_requests
      where id=p_request and order_id=o.id for update;
    if r.mp_dispatch_claimed_at is null or r.status not in ('requested','pending','requires_action','succeeded')
      or r.amount is distinct from p_amount or r.item_ids is distinct from p_items
      or exists(select from actv_payments.participant_refund_requests
        where order_id=o.id and id<>p_request and provider_refund_id=p_refund)
      then raise check_violation; end if;
    requested:=r.requested_at;
    prior:=r.provider_refund_id;
  else
    select * into strict d from actv_payments.mp_duplicate_refunds
      where id=p_request and attempt_id=a.id for update;
    if a.state not in ('captured','reversed') or p_items is distinct from '{}'::uuid[]
      or o.amount is distinct from p_amount then raise check_violation; end if;
    requested:=d.requested_at;
    prior:=d.provider_refund_id;
  end if;

  if p_created is null or p_created<greatest(requested,r.mp_dispatch_claimed_at)-interval '1 minute'
    or p_created>requested+interval '16 minutes' or p_created>clock_timestamp()+interval '1 minute'
    then raise check_violation; end if;
  if prior is null then
    insert into actv_payments.mp_refund_review(request_id,order_id,attempt_id,payment_id,provider_refund_id,
      amount,item_ids,operator_id,support_case,provider_created_at)
      values(p_request,o.id,a.id,p_payment,p_refund,p_amount,p_items,p_operator,p_case,p_created);
  elsif prior<>p_refund or not exists(select from actv_payments.mp_refund_review where request_id=p_request
      and order_id=o.id and attempt_id=a.id and payment_id=p_payment and provider_refund_id=p_refund
      and amount=p_amount and item_ids=p_items and support_case=p_case and provider_created_at=p_created) then
    raise check_violation;
  end if;
  result:=actv_payments.actv_record_mp_scoped_refund(p_request,a.id,p_refund,p_status);
  return result;
end $$;
revoke all on function public.actv_bind_mp_reviewed_refund(uuid,uuid,uuid,uuid,text,text,bigint,uuid[],timestamptz,text,text) from public,anon,authenticated;
grant execute on function public.actv_bind_mp_reviewed_refund(uuid,uuid,uuid,uuid,text,text,bigint,uuid[],timestamptz,text,text) to service_role;
create or replace function public.actv_claim_mp_known_refund()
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
    'collector',o.mercadopago_collector_id,'captured',c.amount,
    'known_refunds',coalesce((select jsonb_object_agg(prior.provider_refund_id,prior.amount)
      from actv_payments.participant_refund_requests prior where prior.order_id=o.id
        and prior.id<>r.id and prior.provider_refund_id is not null),'{}'::jsonb)
  )
  from claimed r join actv_payments.orders o on o.id=r.order_id
  join actv_payments.captures c on c.order_id=o.id
  join actv_payments.mercadopago_attempts a on a.order_id=o.id and a.payment_id=o.mercadopago_payment_id
$$;

notify pgrst,'reload schema';
commit;
