begin;

-- Pause only new reservations for the event/seller returning repeated 10107
-- responses. A lookup miss is never authority to POST again or erase a hold.
create index if not exists actv_mp_recent_submissions
  on actv_payments.mercadopago_attempts(submission_observed_at desc,order_id)
  where submission_observed_at is not null;

create table actv_payments.payment_case_history (
  id bigint generated always as identity primary key,
  order_id uuid not null references actv_payments.orders(id),
  actor uuid not null,
  assigned boolean not null,
  recorded_at timestamptz not null default clock_timestamp()
);
alter table actv_payments.payment_case_history enable row level security;
revoke all on actv_payments.payment_case_history from public,anon,authenticated,service_role;
revoke all on sequence actv_payments.payment_case_history_id_seq from public,anon,authenticated,service_role;
create index actv_case_history_order on actv_payments.payment_case_history(order_id,id desc);

-- The current manager takes or releases responsibility. A second manager
-- cannot silently overwrite ownership. No payment state is written here.
create function public.actv_claim_payment_case(p_order_id uuid,p_live_mode boolean,p_assign boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare last_action actv_payments.payment_case_history;
begin
  if actv_payments.is_manager(auth.uid()) is distinct from true then raise insufficient_privilege; end if;
  if p_assign is null or not exists(select from actv_payments.orders
      where id=p_order_id and live_mode=p_live_mode) then raise invalid_parameter_value; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_order_id::text,22800));
  select * into last_action from actv_payments.payment_case_history
    where order_id=p_order_id order by id desc limit 1;
  if last_action.assigned and last_action.actor<>auth.uid() and actv_payments.is_manager(last_action.actor)
    then raise exception 'Otro administrador ya tomó este caso' using errcode='PT409'; end if;
  if coalesce(last_action.assigned,false)=p_assign and (not p_assign or last_action.actor=auth.uid()) then return true; end if;
  insert into actv_payments.payment_case_history(order_id,actor,assigned) values(p_order_id,auth.uid(),p_assign);
  return true;
end $$;
revoke all on function public.actv_claim_payment_case(uuid,boolean,boolean) from public,anon,service_role;
grant execute on function public.actv_claim_payment_case(uuid,boolean,boolean) to authenticated;

CREATE OR REPLACE FUNCTION public.actv_reserve_mp_direct(p_event_id uuid, p_request_id uuid, p_items jsonb, p_buyer_email text, p_collector_id text, p_live_mode boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_order actv_payments.orders; v_id uuid;
begin
  v_id:=(public.actv_create_mercadopago_order(p_event_id,p_request_id,p_items,p_buyer_email,p_live_mode)->>'order_id')::uuid;
  select * into strict v_order from actv_payments.orders where id=v_id for update;
  if v_order.mercadopago_collector_id is distinct from p_collector_id or v_order.mercadopago_preference_id is not null
    or v_order.mercadopago_claim_id is not null then
    raise exception 'Vendedor o flujo incompatible' using errcode='23514'; end if;
  if not v_order.mercadopago_direct and not v_order.live_mode and (
    select count(*)=3 and bool_and(coalesce(recent.pricing,false)) from (
      select a.submission_http_status=400 and a.submission_provider_error='bad_request'
        and a.submission_cause_codes=array['10107']::text[] and a.payment_id is null as pricing
      from actv_payments.mercadopago_attempts a join actv_payments.orders o on o.id=a.order_id
      where o.event_id=v_order.event_id and o.mercadopago_collector_id=v_order.mercadopago_collector_id
        and not o.live_mode and a.submission_observed_at>now()-interval '10 minutes'
      order by a.submission_observed_at desc,a.id desc limit 3
    ) recent
  ) then raise exception 'mp_sandbox_10107_cooldown' using errcode='PT429'; end if;
  update actv_payments.orders set mercadopago_direct=true where id=v_id and not mercadopago_direct;
  return actv_payments.mp_direct_order(v_id);
end $function$;
CREATE OR REPLACE FUNCTION actv_payments.payment_health(p_live_mode boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with pending_events as (
    select e.event_id,e.account_id,e.type,e.object_id,e.order_id,
           e.received_at,e.retry_after,e.attempts,e.failure_code
    from actv_payments.provider_events e
    where e.live_mode=p_live_mode and e.processed_at is null
  ), folio_gaps as (
    select c.order_id,c.account_id,c.charge_id,c.provider_payment_id,
           c.captured_at,c.amount,c.currency,o.event_id,o.channel,o.state,o.item_count,
           coalesce((actv_payments.financial_order_state(c.order_id)->>'refunded')::bigint,0) as refunded_minor
    from actv_payments.captures c
    join actv_payments.orders o on o.id=c.order_id
    where c.live_mode=p_live_mode
      and (
        -- Retain the existing whole-order signal for holds and fully refunded orders.
        not exists (
          select from actv_payments.items i join public.inscripciones r on r.actv_order_item_id=i.id
          where i.order_id=c.order_id and r.actv_eligible is true
        )
        -- With an eligible numbered registration for EVERY item there can
        -- be no missing eligible item, regardless of holds or reversals.
        -- Only candidate gaps require the expensive financial projection.
        or case when exists (
          select from actv_payments.items i
          where i.order_id=c.order_id and not exists (
            select from public.inscripciones r where r.actv_order_item_id=i.id
              and r.actv_eligible is true and r.folio_asignado is not null
          )
        ) then exists (
          select from actv_payments.financial_item_state(c.order_id) expected
          where expected.eligible and not exists (
            select from public.inscripciones r
            where r.actv_order_item_id=expected.item_id and r.actv_eligible is true
              and r.folio_asignado is not null
          )
        ) else false end
      )
  ), missing_folios as (
    select * from folio_gaps where refunded_minor<amount
  ), refunded_folios as (
    select * from folio_gaps where refunded_minor>=amount
  ), failed_payouts as (
    select s.account_id,s.payout_id,s.amount,s.currency,s.recorded_at
    from actv_payments.settlements s
    where s.live_mode=p_live_mode and s.state='failed'
  ), pending_refunds as (
    select r.id,r.order_id,c.account_id,c.charge_id,r.provider_refund_id,r.requested_at,
           a.state,r.recovery_after,r.recovery_attempts,r.recovery_failure
    from actv_payments.refund_requests r
    join actv_payments.orders o on o.id=r.order_id
    join actv_payments.captures c on c.order_id=o.id
      and (c.account_id,c.live_mode,c.provider_payment_id,c.amount,c.currency)=
        (o.account_id,o.live_mode,o.provider_payment_id,o.amount,o.currency)
    left join actv_payments.adjustments a
      on (a.account_id,a.live_mode,a.reference,a.payment_id,a.amount,a.currency)=
        (c.account_id,c.live_mode,r.provider_refund_id,c.provider_payment_id,c.amount,c.currency)
      and a.kind='refund'
    where o.live_mode=p_live_mode and o.channel in ('online','terminal')
      and c.charge_id is not null and (a.state is null or a.state in ('pending','requires_action'))
    union all
    select r.id,r.order_id,c.account_id,c.charge_id,r.provider_refund_id,r.requested_at,
      r.status,r.recovery_after,r.recovery_attempts,null::text
    from actv_payments.participant_refund_requests r
    join actv_payments.orders o on o.id=r.order_id
    join actv_payments.captures c on c.order_id=o.id
    where o.live_mode=p_live_mode and o.channel<>'cash'
      and r.status in ('requested','pending','requires_action')
    union all
    select d.id,o.id,null,null,d.provider_refund_id,d.requested_at,
      d.status,d.requested_at,0,null
    from actv_payments.mp_duplicate_refunds d
    join actv_payments.mercadopago_attempts a on a.id=d.attempt_id
    join actv_payments.orders o on o.id=a.order_id
    where o.live_mode=p_live_mode and d.status in ('requested','pending')
    union all
    select r.id,r.order_id,null,null,r.provider_refund_id,r.requested_at,
      coalesce(r.provider_status,'requested'),r.recovery_after,r.recovery_attempts,r.recovery_failure
    from actv_payments.refund_requests r join actv_payments.orders o on o.id=r.order_id
    where o.live_mode=p_live_mode and o.payment_provider='mercadopago'
      and coalesce(r.provider_status,'requested') in ('requested','pending','requires_action')
  )
  select jsonb_build_object(
    'live_mode',p_live_mode,
    'observed_at',now(),
    'webhooks',(
      select jsonb_build_object(
        'pending',count(*),
        'due',count(*) filter (where e.retry_after<=now()),
        'overdue',count(*) filter (where e.received_at<now()-interval '5 minutes'),
        'failed',count(*) filter (where e.failure_code is not null),
        'oldest_received_at',min(e.received_at),
        'oldest_age_seconds',floor(extract(epoch from(now()-min(e.received_at))))::bigint,
        'earliest_retry_at',min(e.retry_after),
        'max_attempts',coalesce(max(e.attempts),0),
        'examples',coalesce((
          select jsonb_agg(to_jsonb(sample) order by sample.received_at,sample.event_id,sample.account_id)
          from (
            select * from pending_events pe
            where pe.failure_code is not null or pe.received_at<now()-interval '5 minutes'
            order by pe.received_at,pe.event_id,pe.account_id limit 20
          ) sample
        ),'[]'::jsonb)
      )
      from pending_events e
    ),
    'refund_recovery',(
      select jsonb_build_object(
        'pending',count(*),
        'due',count(*) filter (where r.recovery_after<=now()),
        'failed',count(*) filter (where r.recovery_failure is not null),
        'oldest_requested_at',min(r.requested_at),
        'max_attempts',coalesce(max(r.recovery_attempts),0),
        'examples',coalesce((
          select jsonb_agg(to_jsonb(sample) order by sample.requested_at,sample.id)
          from (select r.*,o.payment_provider from pending_refunds r join actv_payments.orders o on o.id=r.order_id order by r.requested_at,r.id limit 20) sample
        ),'[]'::jsonb)
      )
      from pending_refunds r
    ),
    'counts',jsonb_build_object(
      'captured_without_eligible_folios',(select count(*) from missing_folios),
      'refunded_without_eligible_folios',(select count(*) from refunded_folios),
      'failed_payouts',(select count(*) from failed_payouts),
      -- An absent observation on an explicit exemption is informational.
      -- Never write zero into the provider ledger to manufacture evidence.
      'mp_fee_unobserved_zero',(select count(*) from actv_payments.orders o join actv_payments.captures c on c.order_id=o.id
        where o.live_mode=p_live_mode and o.mercadopago_direct and o.application_fee_amount=0
          and actv_payments.mp_observed_fee(o.id) is null),
      'mp_fee_attention',(select count(*) from actv_payments.orders o join actv_payments.captures c on c.order_id=o.id
        where o.live_mode=p_live_mode and o.mercadopago_direct
          and (o.application_fee_amount<>0 or actv_payments.mp_observed_fee(o.id) is not null)
          and actv_payments.mp_observed_fee(o.id) is distinct from o.application_fee_amount)
    ),
    'captured_without_eligible_folios',coalesce((
      select jsonb_agg(to_jsonb(sample) order by sample.captured_at,sample.order_id)
      from (select * from missing_folios order by captured_at,order_id limit 20) sample
    ),'[]'::jsonb),
    'mp_fee_attention',coalesce((
      select jsonb_agg(to_jsonb(sample) order by sample.captured_at desc,sample.order_id)
      from (select o.id order_id,c.captured_at,c.currency,o.application_fee_amount expected,
        actv_payments.mp_observed_fee(o.id) observed
        from actv_payments.orders o join actv_payments.captures c on c.order_id=o.id
        where o.live_mode=p_live_mode and o.mercadopago_direct
          and (o.application_fee_amount<>0 or actv_payments.mp_observed_fee(o.id) is not null)
          and actv_payments.mp_observed_fee(o.id) is distinct from o.application_fee_amount
        order by c.captured_at desc,o.id limit 20) sample
    ),'[]'::jsonb),
    'failed_payouts',coalesce((
      select jsonb_agg(to_jsonb(sample) order by sample.recorded_at desc,sample.payout_id,sample.account_id)
      from (select * from failed_payouts order by recorded_at desc,payout_id,account_id limit 20) sample
    ),'[]'::jsonb)
  )
$function$;
CREATE OR REPLACE FUNCTION public.actv_admin_mp_reconciliation(p_operator uuid, p_live_mode boolean, p_order uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb;
begin
  if not actv_payments.is_manager(p_operator) then raise exception 'No autorizado' using errcode='42501'; end if;
  select jsonb_agg(to_jsonb(detail) order by detail.historical_only,detail.created_at desc,detail.id desc) into result
  from (
    select (not o.live_mode and o.state='closed' and a.state='rejected' and a.payment_id is not null and r.attempt_id is null) as historical_only,
      a.id,a.payment_id,a.created_at,a.last_lookup_error,a.retry_after,a.state,
      o.expires_at<=now() as expired,
      (r.attempt_id is not null and r.resolved_at is null) as resolution_pending,
      (a.payment_id is not null and a.payment_id=o.mercadopago_payment_id and (o.application_fee_amount<>0 or a.fee_observed is not null) and a.fee_observed is distinct from o.application_fee_amount) as fee_attention,
      a.submission_observed_at,a.submission_outcome,a.submission_http_status,
      a.submission_provider_error,a.submission_cause_codes,
      (a.payment_id is distinct from o.mercadopago_payment_id and o.mercadopago_payment_id is not null
        and a.payment_id is not null and a.state in ('captured','reversed')) as additional_charge,
      (not o.live_mode and a.payment_id<>o.mercadopago_payment_id and coalesce(d.status,'requested')<>'succeeded'
        and (a.state='captured' or d.id is not null)
        and exists(select 1 from public.inscripciones i join actv_payments.items x on x.id=i.actv_order_item_id
          where x.order_id=o.id)) as duplicate_refundable,
      o.amount as duplicate_amount,d.status as duplicate_refund_status,d.provider_refund_id as duplicate_refund_id
    from actv_payments.mercadopago_attempts a join actv_payments.orders o on o.id=a.order_id
    left join actv_payments.mp_duplicate_refunds d on d.attempt_id=a.id
    left join actv_payments.mp_expired_attempt_resolution r on r.attempt_id=a.id
    where o.id=p_order and o.live_mode=p_live_mode and o.mercadopago_direct
      and (a.last_lookup_error is not null or (a.submission_outcome is not null
        and a.submission_outcome<>'payment_received' and a.state in ('processing','rejected')) or (
        o.mercadopago_payment_id is not null and a.payment_id<>o.mercadopago_payment_id
        and a.state in ('captured','reversed')) or (not o.live_mode and (
        (not o.live_mode and o.state='closed' and a.state='rejected' and a.payment_id is not null and r.attempt_id is null) or
        (r.attempt_id is not null and r.resolved_at is null) or
        (o.state='pending' and o.expires_at<=now() and a.state in ('processing','action_required','rejected')) or
        (a.payment_id is not null and a.payment_id=o.mercadopago_payment_id and (o.application_fee_amount<>0 or a.fee_observed is not null) and a.fee_observed is distinct from o.application_fee_amount))))
    order by (not o.live_mode and o.state='closed' and a.state='rejected' and a.payment_id is not null and r.attempt_id is null),a.created_at desc,a.id desc limit 20
  ) detail;
  return coalesce(result,'[]'::jsonb);
end $function$;
CREATE OR REPLACE FUNCTION actv_payments.actv_payment_incident_page(p_live_mode boolean, p_offset integer, p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_queue jsonb; v_backlog jsonb;
begin
  if not actv_payments.is_manager(auth.uid()) then
    raise exception 'No autorizado' using errcode='42501';
  end if;
  if p_live_mode is null then
    raise exception 'Se requiere el modo de pago' using errcode='22023';
  end if;
  if p_offset is null or p_offset<0 or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Paginación inválida' using errcode='22023';
  end if;
  with expired as (
    select * from actv_payments.expired_payment_orders(p_live_mode)
  ), reviews as (
    select * from actv_payments.actionable_payment_reviews(p_live_mode)
  ), mp_attempts as (
    select * from actv_payments.overdue_mp_attempts(p_live_mode)
  ), pending_refunds as (
    select r.id,r.order_id,c.account_id,c.charge_id,r.provider_refund_id,r.requested_at,
           a.state,r.recovery_after,r.recovery_attempts,r.recovery_failure
    from actv_payments.refund_requests r
    join actv_payments.orders o on o.id=r.order_id
    join actv_payments.captures c on c.order_id=o.id
      and (c.account_id,c.live_mode,c.provider_payment_id,c.amount,c.currency)=
        (o.account_id,o.live_mode,o.provider_payment_id,o.amount,o.currency)
    left join actv_payments.adjustments a
      on (a.account_id,a.live_mode,a.reference,a.payment_id,a.amount,a.currency)=
        (c.account_id,c.live_mode,r.provider_refund_id,c.provider_payment_id,c.amount,c.currency)
      and a.kind='refund'
    where o.live_mode=p_live_mode and o.channel in ('online','terminal')
      and c.charge_id is not null and (a.state is null or a.state in ('pending','requires_action'))
    union all
    select r.id,r.order_id,c.account_id,c.charge_id,r.provider_refund_id,r.requested_at,
      r.status,r.recovery_after,r.recovery_attempts,null::text
    from actv_payments.participant_refund_requests r
    join actv_payments.orders o on o.id=r.order_id
    join actv_payments.captures c on c.order_id=o.id
    where o.live_mode=p_live_mode and o.channel<>'cash'
      and r.status in ('requested','pending','requires_action')
    union all
    select d.id,o.id,null,null,d.provider_refund_id,d.requested_at,
      d.status,d.requested_at,0,null
    from actv_payments.mp_duplicate_refunds d
    join actv_payments.mercadopago_attempts a on a.id=d.attempt_id
    join actv_payments.orders o on o.id=a.order_id
    where o.live_mode=p_live_mode and d.status in ('requested','pending')
    union all
    select r.id,r.order_id,null,null,r.provider_refund_id,r.requested_at,
      coalesce(r.provider_status,'requested'),r.recovery_after,r.recovery_attempts,r.recovery_failure
    from actv_payments.refund_requests r join actv_payments.orders o on o.id=r.order_id
    where o.live_mode=p_live_mode and o.payment_provider='mercadopago'
      and coalesce(r.provider_status,'requested') in ('requested','pending','requires_action')
  ), refund_cases as (
    select distinct order_id from pending_refunds
  ), fee_cases as (
    select o.id order_id from actv_payments.orders o join actv_payments.captures c on c.order_id=o.id
      where o.live_mode=p_live_mode and o.mercadopago_direct
        and (o.application_fee_amount<>0 or actv_payments.mp_observed_fee(o.id) is not null)
        and actv_payments.mp_observed_fee(o.id) is distinct from o.application_fee_amount
  ), flags as (
    select order_id,true as expired,false as review,false as mp_pending,false as mp_unmatched
      from expired where provider_reference
    union all
    select order_id,false,true,false,false from reviews
    union all
    select order_id,false,false,true,last_lookup_error='mercadopago_payment_not_found'
      from mp_attempts
    union all
    select order_id,false,false,false,false from refund_cases
    union all
    select order_id,false,false,false,false from fee_cases
  ), cases as (
    select order_id,bool_or(expired) as expired,bool_or(review) as review,
      bool_or(mp_pending) as mp_pending,coalesce(bool_or(mp_unmatched),false) as mp_unmatched
      from flags group by order_id
  ), sample as (
    select cases.*,o.created_at,o.payment_provider,
      exists(select from refund_cases f where f.order_id=o.id) refund_pending,
      exists(select from fee_cases f where f.order_id=o.id) fee_pending,
      exists(select from actv_payments.participant_refund_requests q where q.order_id=o.id
        and q.status in ('requested','pending','requires_action') and q.mp_dispatch_claimed_at is not null
        and q.provider_refund_id is null) refund_needs_reference,
      exists(select from actv_payments.mercadopago_attempts a where a.order_id=o.id
        and a.submission_http_status=400 and a.submission_cause_codes=array['10107']::text[]
        and a.state='processing' and a.payment_id is null) mp_10107,
      exists(select from actv_payments.mercadopago_attempts a where a.order_id=o.id
        and a.last_lookup_error='mercadopago_capture_mismatch') mp_conflict,
      greatest(0,floor(extract(epoch from (now()-o.created_at))/60))::bigint age_minutes,
      g.name organizer_name,e.fecha event_date,
      case when h.assigned and actv_payments.is_manager(h.actor) then right(h.actor::text,8) end as responsible,
      coalesce(h.assigned and h.actor=auth.uid(),false) assigned_to_me,
      coalesce(o.acceptance_context#>>'{event,name}',e.nombre_carrera) as event_name,
      o.amount,o.currency
      from cases join actv_payments.orders o on o.id=cases.order_id
      join public.eventos e on e.id=o.event_id
      join actv_payments.organizers g on g.id=o.organizer_id
      left join lateral (select actor,assigned from actv_payments.payment_case_history
        where order_id=o.id order by id desc limit 1) h on true
      order by o.created_at,cases.order_id offset p_offset limit p_limit
  )
  select jsonb_build_object('by_provider',jsonb_build_object(
    'stripe',(select count(*) from cases k join actv_payments.orders z on z.id=k.order_id where z.payment_provider='stripe'),
    'mercadopago',(select count(*) from cases k join actv_payments.orders z on z.id=k.order_id where z.payment_provider='mercadopago')),
    'total',(select count(*) from cases),'offset',p_offset,'limit',p_limit,
    'orders',coalesce((select jsonb_agg(to_jsonb(s) order by s.created_at,s.order_id) from sample s),'[]'::jsonb)),
  jsonb_build_object(
    'provider_orders_overdue',(select count(*) from expired where provider_reference),
    'expired_orders_without_provider_reference',(select count(*) from expired where not provider_reference),
    'orders_require_review',(select count(*) from reviews),
    'mercadopago_attempts_overdue',(select count(*) from mp_attempts),
    'mercadopago_lookup_unmatched_overdue',(select count(*) from mp_attempts
      where last_lookup_error='mercadopago_payment_not_found'),
    'oldest_provider_order_age_seconds',(select floor(extract(epoch from(now()-min(created_at))))::bigint
      from expired where provider_reference),
    'oldest_expired_without_provider_reference_seconds',(select floor(extract(epoch from(now()-min(expires_at))))::bigint
      from expired where not provider_reference),
    'oldest_review_order_age_seconds',(select floor(extract(epoch from(now()-min(created_at))))::bigint from reviews)
  )
    into v_queue,v_backlog;
  return actv_payments.payment_health(p_live_mode)||jsonb_build_object(
    'providers',(select jsonb_object_agg(provider,jsonb_build_object(
      'running',coalesce(w.enabled_at is not null and w.last_run_healthy and w.last_succeeded_at>=w.enabled_at
        and w.last_succeeded_at>now()-interval '5 minutes',false),
      'last_success',w.last_succeeded_at,
      'unresolved',(v_queue->'by_provider'->provider)))
      from (values('stripe'),('mercadopago')) as p(provider)
      left join actv_payments.worker_health w on w.live_mode=p_live_mode and w.worker=p.provider||'_reconciliation'),
    'backlog',v_backlog,'backlog_queue',v_queue,
    'settled_partial_refunds',(select count(*) from actv_payments.orders o
      where o.live_mode=p_live_mode and o.state='review' and actv_payments.settled_partial_refund(o.id)),
    'monitor',jsonb_build_object('notifications_enabled',(select (metrics->>'notifications_enabled')::boolean from actv_payments.health_samples where live_mode=p_live_mode order by observed_minute desc limit 1),
      'last_delivery_state',(select delivery_state from actv_payments.health_incidents where live_mode=p_live_mode order by observed_at desc,id desc limit 1)),
    'cash_custody',jsonb_build_object(
      'pending_tenders',(select count(*) from actv_payments.orders o
        left join actv_payments.cash_tender_intents t on t.order_id=o.id
        where o.live_mode=p_live_mode and o.channel='cash' and o.state='pending'
          and (o.expires_at<=now() or t.state in ('prepared','retained'))),
      'prepared_refunds',(select count(*) from actv_payments.cash_refund_preparations q
        join actv_payments.participant_refund_requests r on r.id=q.request_id
        join actv_payments.orders o on o.id=r.order_id
        where o.live_mode=p_live_mode and r.status in ('requested','pending','requires_action'))));
end $function$;

commit;
