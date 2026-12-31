begin;

-- All three queues are for authenticated lookups of already bound sandbox
-- refunds. Never infer a provider ID or retry a money movement on a timer.
alter table actv_payments.mp_duplicate_refunds
  add column recovery_after timestamptz not null default now();
create index actv_duplicate_refund_due on actv_payments.mp_duplicate_refunds(recovery_after,id)
  where status='pending' and provider_refund_id is not null;

create or replace function public.actv_claim_mp_known_refund()
returns jsonb language sql security definer set search_path='' as $$
  with participant as (
    select r.id, r.recovery_after due_at, 'participant' kind
    from actv_payments.participant_refund_requests r
    join actv_payments.orders o on o.id=r.order_id
    join actv_payments.captures c on c.order_id=o.id and c.provider_payment_id=o.mercadopago_payment_id
      and c.live_mode=o.live_mode and c.amount=o.amount and c.currency=o.currency
    join actv_payments.mercadopago_attempts a on a.order_id=o.id and a.payment_id=o.mercadopago_payment_id
    where not o.live_mode and o.mercadopago_direct and o.payment_provider='mercadopago' and o.channel='online'
      and r.status in ('requested','pending','requires_action') and r.provider_refund_id is not null
      and r.recovery_after<=now()
    order by r.recovery_after,r.id limit 1 for update of r skip locked
  ), duplicate as (
    select d.id, d.recovery_after due_at, 'duplicate' kind
    from actv_payments.mp_duplicate_refunds d
    join actv_payments.mercadopago_attempts a on a.id=d.attempt_id
    join actv_payments.orders o on o.id=a.order_id and o.mercadopago_payment_id<>a.payment_id
    where not o.live_mode and o.mercadopago_direct and o.payment_provider='mercadopago' and o.channel='online'
      and d.provider_refund_id is not null and d.status='pending' and d.recovery_after<=now()
    order by d.recovery_after,d.id limit 1 for update of d skip locked
  ), late as (
    select r.id, r.recovery_after due_at, 'late' kind
    from actv_payments.refund_requests r
    join actv_payments.orders o on o.id=r.order_id
    join actv_payments.captures c on c.order_id=o.id and c.provider_payment_id=o.mercadopago_payment_id
      and c.live_mode=o.live_mode and c.amount=o.amount and c.currency=o.currency
    join actv_payments.mercadopago_attempts a on a.order_id=o.id and a.payment_id=o.mercadopago_payment_id
    where not o.live_mode and o.mercadopago_direct and o.payment_provider='mercadopago' and o.channel='online'
      and r.reason='late_payment' and r.provider_refund_id is not null and r.provider_status='pending'
      and r.recovery_after<=now()
    order by r.recovery_after,r.id limit 1 for update of r skip locked
  ), due as (
    select * from participant union all select * from duplicate union all select * from late
    order by due_at,id,kind limit 1
  ), claimed as (
    update actv_payments.participant_refund_requests r
      set recovery_attempts=least(24,r.recovery_attempts+1),
          recovery_after=now()+make_interval(mins=>least(60,2*(r.recovery_attempts+1)))
      from due where due.kind='participant' and r.id=due.id returning r.*
  ), extra as (
    update actv_payments.mp_duplicate_refunds d set recovery_after=now()+interval '5 minutes'
      from due where due.kind='duplicate' and d.id=due.id returning d.*
  ), whole as (
    update actv_payments.refund_requests r
      set recovery_attempts=least(24,r.recovery_attempts+1),
          recovery_after=now()+make_interval(mins=>least(60,2*(r.recovery_attempts+1)))
      from due where due.kind='late' and r.id=due.id returning r.*
  )
  select to_jsonb(r)||jsonb_build_object(
    'duplicate',false,'attempt_id',a.id,'payment_id',a.payment_id,
    'collector',o.mercadopago_collector_id,'captured',o.amount,
    'known_refunds',coalesce((select jsonb_object_agg(prior.provider_refund_id,prior.amount)
      from actv_payments.participant_refund_requests prior where prior.order_id=o.id
        and prior.id<>r.id and prior.provider_refund_id is not null),'{}'::jsonb)
  )
  from claimed r join actv_payments.orders o on o.id=r.order_id
  join actv_payments.mercadopago_attempts a on a.order_id=o.id and a.payment_id=o.mercadopago_payment_id
  union all
  select jsonb_build_object('id',d.id,'order_id',o.id,'amount',o.amount,'captured',o.amount,
    'provider_refund_id',d.provider_refund_id,'requested_at',d.requested_at,'status',d.status,
    'recovery_after',d.recovery_after,'duplicate',true,'attempt_id',a.id,'payment_id',a.payment_id,
    'collector',o.mercadopago_collector_id)
  from extra d join actv_payments.mercadopago_attempts a on a.id=d.attempt_id
  join actv_payments.orders o on o.id=a.order_id
  union all
  select jsonb_build_object('id',r.id,'order_id',o.id,'amount',o.amount,'captured',o.amount,
    'provider_refund_id',r.provider_refund_id,'requested_at',r.requested_at,'status',r.provider_status,
    'recovery_after',r.recovery_after,'duplicate',false,'attempt_id',a.id,'payment_id',a.payment_id,
    'collector',o.mercadopago_collector_id)
  from whole r join actv_payments.orders o on o.id=r.order_id
  join actv_payments.mercadopago_attempts a on a.order_id=o.id and a.payment_id=o.mercadopago_payment_id
$$;

create or replace function public.actv_defer_mp_refund_lookup(p_request uuid,p_refund text,p_lease timestamptz,p_wait integer)
returns void language sql security definer set search_path='' as $$
  update actv_payments.participant_refund_requests r set recovery_after=
    greatest(r.recovery_after,clock_timestamp()+make_interval(secs=>least(3600,greatest(1,p_wait))))
  from actv_payments.orders o
  where r.id=p_request and r.provider_refund_id=p_refund and r.recovery_after=p_lease
    and r.status in ('requested','pending','requires_action') and o.id=r.order_id
    and o.payment_provider='mercadopago' and o.mercadopago_direct and not o.live_mode;
  update actv_payments.mp_duplicate_refunds d set recovery_after=
    greatest(d.recovery_after,clock_timestamp()+make_interval(secs=>least(3600,greatest(1,p_wait))))
  from actv_payments.mercadopago_attempts a join actv_payments.orders o on o.id=a.order_id
  where d.attempt_id=a.id and d.id=p_request and d.provider_refund_id=p_refund and d.recovery_after=p_lease
    and d.status='pending' and o.payment_provider='mercadopago' and o.mercadopago_direct and not o.live_mode;
  update actv_payments.refund_requests r set recovery_after=
    greatest(r.recovery_after,clock_timestamp()+make_interval(secs=>least(3600,greatest(1,p_wait))))
  from actv_payments.orders o
  where r.id=p_request and r.provider_refund_id=p_refund and r.recovery_after=p_lease
    and r.provider_status='pending' and r.reason='late_payment' and o.id=r.order_id
    and o.payment_provider='mercadopago' and o.mercadopago_direct and not o.live_mode
$$;

-- Record only an existing, manager-authorized, bound late refund. Preserve the
-- original operator. Never create a request or associate a new refund ID here.
create or replace function public.actv_record_mp_scoped_refund(p_request uuid,p_attempt uuid,p_refund text,p_status text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare late record;
begin
  perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
  if p_status is null or p_status not in ('pending','succeeded') then raise check_violation; end if;
  select o.id,o.amount,a.payment_id,r.provider_status into late
  from actv_payments.mercadopago_attempts a
  join actv_payments.orders o on o.id=a.order_id and o.mercadopago_payment_id=a.payment_id
  join actv_payments.captures c on c.order_id=o.id and c.provider_payment_id=a.payment_id
    and c.live_mode=o.live_mode and c.amount=o.amount and c.currency=o.currency
  join actv_payments.refund_requests r on r.order_id=o.id
  where a.id=p_attempt and not o.live_mode and o.mercadopago_direct and o.payment_provider='mercadopago'
    and o.channel='online' and r.reason='late_payment' and r.provider_status in ('pending','succeeded')
    and r.id=p_request and r.provider_refund_id=p_refund and p_refund ~ '^[1-9][0-9]{0,18}$'
    for update of o,r;
  if found then
    if late.provider_status='succeeded' then p_status:='succeeded';
    elsif p_status='succeeded' then
      perform public.actv_apply_mp_direct(p_attempt,late.payment_id,'reversed',late.amount,null,null);
      update actv_payments.refund_requests set provider_status='succeeded',observed_at=now(),recovery_failure=null
        where id=p_request;
    end if;
    return jsonb_build_object('id',p_request,'refund',p_refund,'status',p_status,'amount',late.amount);
  end if;
  if not exists(select from actv_payments.mercadopago_attempts a
      join actv_payments.orders o on o.id=a.order_id where a.id=p_attempt and (
        (a.payment_id=o.mercadopago_payment_id and exists(select from actv_payments.participant_refund_requests
          where id=p_request and order_id=o.id and provider_refund_id=p_refund))
        or (a.payment_id<>o.mercadopago_payment_id and exists(select from actv_payments.mp_duplicate_refunds
          where id=p_request and attempt_id=a.id and provider_refund_id=p_refund))))
    then raise check_violation; end if;
  return actv_payments.actv_record_mp_scoped_refund(p_request,p_attempt,p_refund,p_status);
end $$;

-- The submit handler records a *definitive card input rejection* before
-- marking the attempt rejected. Recover a crash between those operations.
-- Neither an empty search nor 10107/4050/transport failures are evidence.
create or replace function public.actv_close_expired_mp_orders(p_limit integer)
returns integer language plpgsql security definer set search_path='' as $$
declare v_order uuid; v_closed integer:=0;
begin
  if p_limit is null or p_limit not between 1 and 100 then raise check_violation; end if;
  for v_order in
    select o.id from actv_payments.orders o
    where not o.live_mode and o.mercadopago_direct and o.state='pending'
      and o.expires_at<=now()-interval '5 minutes' and o.mercadopago_payment_id is null
      and not exists(select from actv_payments.captures c where c.order_id=o.id)
      and not exists(select from actv_payments.items i join public.inscripciones r on r.actv_order_item_id=i.id where i.order_id=o.id)
      and not exists(select from actv_payments.mercadopago_attempts a where a.order_id=o.id
        and (a.state<>'rejected' or a.notice_payment_id is not null) and not actv_payments.mp_attempt_unsubmitted(a)
        and (a.state='processing' and a.dispatch_claimed_at is not null and a.payment_id is null
          and a.notice_version=0 and a.notice_payment_id is null and a.submission_outcome='card_input_rejected'
          and a.submission_http_status=400 and a.submission_provider_error='bad_request'
          and cardinality(a.submission_cause_codes)=1 and a.submission_cause_codes[1] in
            ('2006','2009','2062','3000','3001','3003','3012','3013','3015','3016')) is not true)
    order by o.expires_at,o.id limit p_limit for update of o skip locked
  loop
    perform from actv_payments.mercadopago_attempts where order_id=v_order order by id for update;
    update actv_payments.mercadopago_attempts a
      set state='rejected',checked_at=clock_timestamp(),retry_after=null,last_lookup_error=null
      where a.order_id=v_order and a.state='processing' and a.dispatch_claimed_at is not null
        and a.payment_id is null and a.notice_version=0 and a.notice_payment_id is null
        and a.submission_outcome='card_input_rejected' and a.submission_http_status=400 and a.submission_provider_error='bad_request'
          and cardinality(a.submission_cause_codes)=1 and a.submission_cause_codes[1] in
            ('2006','2009','2062','3000','3001','3003','3012','3013','3015','3016');
    if public.actv_close_mp_direct(v_order)->>'state'='closed' then v_closed:=v_closed+1; end if;
  end loop;
  return v_closed;
end $$;

commit;
