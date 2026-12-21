begin;

-- Preserve older uncertain requests as potentially sent. For new requests,
-- record the decision to send before issuing any provider POST.
alter table actv_payments.participant_refund_requests add column mp_dispatch_claimed_at timestamptz;
update actv_payments.participant_refund_requests r set mp_dispatch_claimed_at=r.requested_at
from actv_payments.orders o where o.id=r.order_id and o.mercadopago_direct;
alter table actv_payments.participant_refund_requests add column mp_cancel_reason text,
 add column mp_cancelled_by uuid;

create function public.actv_claim_mp_refund_dispatch(p_request uuid,p_attempt uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
  update actv_payments.participant_refund_requests r
    set mp_dispatch_claimed_at=coalesce(r.mp_dispatch_claimed_at,clock_timestamp())
  from actv_payments.mercadopago_attempts a,actv_payments.orders o
  where r.id=p_request and a.id=p_attempt and o.id=r.order_id and a.order_id=o.id
    and a.payment_id=o.mercadopago_payment_id and o.mercadopago_direct and not o.live_mode
    and r.status='requested' and r.provider_refund_id is null
    and r.requested_at>clock_timestamp()-interval '15 minutes';
  return found;
end $$;

create function public.actv_cancel_unsubmitted_mp_refund(p_operator uuid,p_order uuid,p_request uuid,p_reason text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
  if not actv_payments.is_manager(p_operator) then raise insufficient_privilege; end if;
  if length(trim(coalesce(p_reason,''))) not between 3 and 500 then raise check_violation; end if;
  perform 1 from actv_payments.orders o where o.id=p_order and o.mercadopago_direct and not o.live_mode for update;
  if not found then raise check_violation; end if;
  update actv_payments.participant_refund_requests set status='canceled',observed_at=now(),
    mp_cancel_reason=trim(p_reason),mp_cancelled_by=p_operator
  where id=p_request and order_id=p_order and status='requested' and provider_refund_id is null
    and mp_dispatch_claimed_at is null;
  if not found then return false; end if;
  perform actv_payments.refresh_eligibility(p_order);
  return true;
end $$;

revoke all on function public.actv_claim_mp_refund_dispatch(uuid,uuid),
  public.actv_cancel_unsubmitted_mp_refund(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.actv_claim_mp_refund_dispatch(uuid,uuid),
  public.actv_cancel_unsubmitted_mp_refund(uuid,uuid,uuid,text) to service_role;

-- A late, concurrent lookup must never overwrite a definitely canceled request.
create or replace function public.actv_record_mp_scoped_refund(p_request uuid,p_attempt uuid,p_refund text,p_status text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a actv_payments.mercadopago_attempts; o actv_payments.orders; v_amount bigint; v_status text; cumulative bigint;
begin
 perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
 select * into strict a from actv_payments.mercadopago_attempts where id=p_attempt;
 select * into strict o from actv_payments.orders where id=a.order_id for update;
 if o.live_mode or not o.mercadopago_direct or a.payment_id is null or o.mercadopago_payment_id is null
   or p_refund is null or p_refund !~ '^[1-9][0-9]{0,18}$'
   or p_status is null or p_status not in ('pending','succeeded') then raise check_violation; end if;
 if a.payment_id<>o.mercadopago_payment_id then
   update actv_payments.mp_duplicate_refunds set provider_refund_id=p_refund,
     status=case when status='succeeded' then status else p_status end
     where id=p_request and attempt_id=a.id and (provider_refund_id is null or provider_refund_id=p_refund)
     returning o.amount,status into strict v_amount,v_status;
 else
   update actv_payments.participant_refund_requests set provider_refund_id=p_refund,
     observed_at=now(),status=case when status='succeeded' then status else p_status end
     where id=p_request and order_id=o.id and status not in ('canceled','failed') and (provider_refund_id is null or provider_refund_id=p_refund)
     returning amount,status into strict v_amount,v_status;
   select coalesce(sum(amount),0) into cumulative from actv_payments.participant_refund_requests
     where order_id=o.id and status='succeeded' and provider_refund_id is not null;
   if v_status='succeeded' then
     perform public.actv_apply_mp_direct(a.id,a.payment_id,'reversed',cumulative,null,null);
   end if;
 end if;
 return jsonb_build_object('id',p_request,'refund',p_refund,'status',v_status,'amount',v_amount);
end $$;

-- Preserve the individual outcomes and present unresolved states first.
create function actv_payments.participant_refund_status(p_order uuid) returns text
language sql stable set search_path='' as $$
  select status from actv_payments.participant_refund_requests where order_id=p_order
  order by case status when 'requires_action' then 1 when 'pending' then 2
    when 'requested' then 3 when 'failed' then 4 when 'succeeded' then 5 else 6 end,id limit 1
$$;

create function actv_payments.participant_refund_summary(p_order uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_object_agg(status,jsonb_build_object('count',n,'amount',amount)),'{}'::jsonb)
  from (select status,count(*) n,sum(amount) amount from actv_payments.participant_refund_requests
    where order_id=p_order group by status) grouped
$$;

create function actv_payments.mp_observed_fee(p_order uuid) returns bigint
language sql stable set search_path='' as $$
  select a.fee_observed from actv_payments.orders o
  join actv_payments.mercadopago_attempts a on a.order_id=o.id and a.payment_id=o.mercadopago_payment_id
  where o.id=p_order and o.mercadopago_direct
$$;

revoke all on function actv_payments.participant_refund_status(uuid),
  actv_payments.participant_refund_summary(uuid),actv_payments.mp_observed_fee(uuid) from public,anon,authenticated,service_role;

create or replace function public.actv_list_admin_payments(
  p_operator uuid,p_live_mode boolean,p_from date,p_to date,p_channel text,p_state text,p_search text,
  p_offset integer
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_from timestamptz:=p_from::timestamp at time zone 'America/Matamoros';
  v_until timestamptz:=(p_to+1)::timestamp at time zone 'America/Matamoros';
begin
  if not actv_payments.is_manager(p_operator) then raise exception 'No autorizado' using errcode='42501'; end if;
  if p_live_mode is null or p_from is null or p_to is null or p_to<p_from or p_to-p_from>92
    or p_offset is null or p_offset<0 or char_length(coalesce(p_search,''))>120
    or p_channel not in ('online','terminal','cash')
    or p_state not in ('pending','issued','closed','review','voided') then
    raise exception 'Filtro de pagos invÃ¡lido' using errcode='22023';
  end if;

  return (
    with page as (
      select o.id,o.account_id,o.provider_payment_id,o.live_mode,o.payment_provider,o.mercadopago_payment_id,o.mercadopago_refunded,o.state,o.channel,o.created_at,o.amount,
        coalesce(c.captured_at,o.created_at) as transaction_at,
        o.application_fee_amount,e.nombre_carrera as event_name,c.amount as captured,c.captured_at,
        refund.provider_refund_id,refund.provider_status,refund.requested_at as refund_requested_at
      from actv_payments.orders o join public.eventos e on e.id=o.event_id
      left join actv_payments.captures c on c.order_id=o.id
      left join actv_payments.refund_requests refund on refund.order_id=o.id
      where o.live_mode=p_live_mode and coalesce(c.captured_at,o.created_at)>=v_from
        and coalesce(c.captured_at,o.created_at)<v_until
        and (p_channel is null or o.channel=p_channel) and (p_state is null or o.state=p_state)
        and (coalesce(p_search,'')='' or o.id::text=p_search or o.mercadopago_payment_id=p_search or o.provider_payment_id=p_search or c.charge_id=p_search
          or strpos(lower(e.nombre_carrera),lower(p_search))>0 or exists (
            select from actv_payments.items i join public.inscripciones r on r.actv_order_item_id=i.id
            where i.order_id=o.id and r.folio_asignado=p_search
          ))
      order by transaction_at desc,o.id desc offset p_offset limit 26
    ), rows as (
      select p.id,coalesce(p.provider_payment_id,p.mercadopago_payment_id) as provider_payment_id,p.payment_provider as provider,p.state,p.channel,p.transaction_at,p.amount,p.application_fee_amount,
        p.event_name,p.captured,p.captured_at,p.refund_requested_at,(actv_payments.financial_order_state(p.id)->>'refunded')::bigint as refunded,
        coalesce(actv_payments.participant_refund_status(p.id),a.refund_status,p.provider_status,
          case when p.refund_requested_at is not null then 'requested' end) as refund_status,
        actv_payments.participant_refund_summary(p.id) as participant_refund_summary,
        actv_payments.mp_observed_fee(p.id) as mp_observed_fee,
        f.folios
      from page p
      cross join lateral (
        select coalesce(sum(amount) filter (where kind='refund' and state='succeeded'),0) as refunded,
          max(state) filter (where reference=p.provider_refund_id) as refund_status
        from actv_payments.adjustments
        where (account_id,live_mode,payment_id)=(p.account_id,p.live_mode,p.provider_payment_id)
      ) a
      cross join lateral (
        select coalesce(jsonb_agg(r.folio_asignado order by i.number),'[]'::jsonb) as folios
        from actv_payments.items i join public.inscripciones r on r.actv_order_item_id=i.id
        where i.order_id=p.id
      ) f
      order by p.transaction_at desc,p.id desc limit 25
    )
    select jsonb_build_object(
      'rows',coalesce((select jsonb_agg(to_jsonb(r) order by r.transaction_at desc,r.id desc) from rows r),'[]'::jsonb),
      'hasMore',(select count(*)>25 from page),
      'totals',jsonb_build_object(
        'captured',(select coalesce(sum(c.amount),0) from actv_payments.captures c
          join actv_payments.orders o on o.id=c.order_id
          where o.live_mode=p_live_mode and c.captured_at>=v_from and c.captured_at<v_until)+
          (select coalesce(sum(m.amount),0) from actv_payments.mp_duplicate_movements m
            where m.live_mode=p_live_mode and m.kind='duplicate_charge'
              and m.recorded_at>=v_from and m.recorded_at<v_until),
        'refunded',(select coalesce(sum(a.amount),0) from actv_payments.adjustments a
          join actv_payments.orders o on (o.account_id,o.live_mode,o.provider_payment_id)=(a.account_id,a.live_mode,a.payment_id)
          where a.live_mode=p_live_mode and a.recorded_at>=v_from and a.recorded_at<v_until
            and a.kind='refund' and a.state='succeeded')+
          (select coalesce(sum(m.amount),0) from actv_payments.mercadopago_refund_movements m
            join actv_payments.orders o on o.id=m.order_id
            where o.live_mode=p_live_mode and m.recorded_at>=v_from and m.recorded_at<v_until)+
          (select coalesce(sum(m.amount),0) from actv_payments.cash_refund_movements m
           join actv_payments.participant_refund_requests r on r.id=m.request_id join actv_payments.orders o on o.id=r.order_id
           where o.live_mode=p_live_mode and m.recorded_at>=v_from and m.recorded_at<v_until)+
          (select coalesce(sum(m.amount),0) from actv_payments.mp_duplicate_movements m
            where m.live_mode=p_live_mode and m.kind='duplicate_refund'
              and m.recorded_at>=v_from and m.recorded_at<v_until),
        'disputesLost',(select coalesce(sum(a.amount),0) from actv_payments.adjustments a
          join actv_payments.orders o on (o.account_id,o.live_mode,o.provider_payment_id)=(a.account_id,a.live_mode,a.payment_id)
          where a.live_mode=p_live_mode and a.recorded_at>=v_from and a.recorded_at<v_until
            and a.kind='dispute' and a.state='lost'))
    )
  );
end $$;

create or replace function public.actv_find_admin_payment(
  p_operator uuid, p_live_mode boolean, p_reference text, p_order uuid,
  p_event uuid, p_state text, p_offset integer
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_order uuid := p_order;
begin
  if not actv_payments.is_manager(p_operator) then
    raise exception 'No autorizado' using errcode='42501';
  end if;
  if p_live_mode is null or num_nonnulls(p_order, p_reference, p_event) <> 1
    or p_offset is null or p_offset not between 0 and 100000
    or (p_event is null and (p_offset<>0 or p_state is not null))
    or p_state not in ('pending','issued','closed','review','voided')
    or (p_reference is not null and (char_length(p_reference) not between 1 and 120 or p_reference <> btrim(p_reference))) then
    raise exception 'Referencia de pago invÃ¡lida' using errcode='22023';
  end if;
  if p_reference ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    v_order := p_reference::uuid;
  end if;

  return (
    with candidates as (
      (select id from actv_payments.orders
       where p_event is not null and event_id=p_event and live_mode=p_live_mode and (p_state is null or state=p_state)
       order by created_at desc, id desc offset p_offset limit 26)
      union
      select id from actv_payments.orders where id=v_order and live_mode=p_live_mode
      union
      (select id from actv_payments.orders where live_mode=p_live_mode and provider_payment_id=p_reference limit 26)
      union
      (select id from actv_payments.orders where live_mode=p_live_mode and mercadopago_payment_id=p_reference limit 26)
      union
      (select order_id from actv_payments.captures where live_mode=p_live_mode and charge_id=p_reference limit 26)
      union
      (select i.order_id from public.inscripciones r
       join actv_payments.items i on i.id=r.actv_order_item_id
       join actv_payments.orders o on o.id=i.order_id and o.live_mode=p_live_mode
       where r.folio_asignado=p_reference and r.actv_order_item_id is not null limit 26)
    ), page as (
      select o.id, e.nombre_carrera as event_name,
        coalesce(o.provider_payment_id, o.mercadopago_payment_id) as provider_payment_id,
        o.payment_provider as provider, coalesce(c.captured_at, o.created_at) as transaction_at, o.created_at,
        o.channel, o.state, o.amount, c.amount as captured, o.application_fee_amount
      from candidates p join actv_payments.orders o on o.id=p.id
      join public.eventos e on e.id=o.event_id
      left join actv_payments.captures c on c.order_id=o.id
      order by case when p_event is null then coalesce(c.captured_at, o.created_at) else o.created_at end desc, o.id desc limit 25
    ), rows as (
      select p.*, (actv_payments.financial_order_state(p.id)->>'refunded')::bigint as refunded,
        coalesce(actv_payments.participant_refund_status(p.id),
          (select coalesce(r.provider_status, 'requested') from actv_payments.refund_requests r where r.order_id=p.id)) as refund_status,
        actv_payments.participant_refund_summary(p.id) as participant_refund_summary,
        actv_payments.mp_observed_fee(p.id) as mp_observed_fee,
        (select coalesce(jsonb_agg(r.folio_asignado order by i.number), '[]'::jsonb)
         from actv_payments.items i join public.inscripciones r on r.actv_order_item_id=i.id
         where i.order_id=p.id) as folios
      from page p
    )
    select jsonb_build_object(
      'rows', coalesce((select jsonb_agg(to_jsonb(r) - 'created_at'
        order by case when p_event is null then r.transaction_at else r.created_at end desc, r.id desc) from rows r), '[]'::jsonb),
      'eventName', (select nombre_carrera from public.eventos where id=p_event),
      'hasMore', (select count(*)>25 from candidates)
    )
  );
end $$;

create or replace function actv_payments.payment_health(p_live_mode boolean)
returns jsonb
language sql stable
set search_path=''
as $$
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
      and not exists (
        select 1 from actv_payments.items i
        join public.inscripciones r on r.actv_order_item_id=i.id
        where i.order_id=c.order_id and r.actv_eligible is true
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
      'mp_fee_attention',(select count(*) from actv_payments.orders o join actv_payments.captures c on c.order_id=o.id
        where o.live_mode=p_live_mode and o.mercadopago_direct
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
          and actv_payments.mp_observed_fee(o.id) is distinct from o.application_fee_amount
        order by c.captured_at desc,o.id limit 20) sample
    ),'[]'::jsonb),
    'failed_payouts',coalesce((
      select jsonb_agg(to_jsonb(sample) order by sample.recorded_at desc,sample.payout_id,sample.account_id)
      from (select * from failed_payouts order by recorded_at desc,payout_id,account_id limit 20) sample
    ),'[]'::jsonb)
  )
$$;

create or replace function actv_payments.observe_payment_health(p_live_mode boolean,p_notify boolean)
returns void language plpgsql set search_path='' as $$
declare
  v_now timestamptz:=now();
  v_minute timestamptz:=date_trunc('minute',v_now);
  v_health jsonb;
  v_previous text[];
  v_previous_notify boolean;
  v_previous_delivery text;
  v_signals text[]:='{}';
  v_metrics jsonb;
  v_overdue bigint;
  v_missing_folios bigint;
  v_failed_payouts bigint;
  v_failing_refunds bigint;
  v_oldest_refund timestamptz;
  v_backlog jsonb;
  v_cash jsonb;
  v_workers jsonb := '{}'::jsonb;
  v_worker record;
  v_last_progress timestamptz;
begin
  if p_live_mode is null or p_notify is null then
    raise exception 'Explicit payment mode and notification setting required' using errcode='22023';
  end if;
  if not pg_try_advisory_xact_lock(17941002,p_live_mode::integer) then return; end if;
  select signals,(metrics->>'notifications_enabled')::boolean into v_previous,v_previous_notify from actv_payments.health_samples
    where live_mode=p_live_mode order by observed_minute desc limit 1;
  select delivery_state into v_previous_delivery from actv_payments.health_incidents
    where live_mode=p_live_mode order by observed_at desc,id desc limit 1;

  v_health:=actv_payments.payment_health(p_live_mode);
  v_cash:=actv_payments.cash_custody_health(p_live_mode);
  v_overdue:=(v_health#>>'{webhooks,overdue}')::bigint;
  v_missing_folios:=(v_health#>>'{counts,captured_without_eligible_folios}')::bigint;
  v_failing_refunds:=(v_health#>>'{refund_recovery,failed}')::bigint;
  v_oldest_refund:=(v_health#>>'{refund_recovery,oldest_requested_at}')::timestamptz;
  -- An old failed payout can remain failed even after Stripe creates a replacement.
  select count(*) into v_failed_payouts
  from actv_payments.settlements s
  where s.live_mode=p_live_mode and s.state='failed'
    and (s.recorded_at>=v_now-interval '24 hours' or exists (
      select from actv_payments.provider_events e
      where e.live_mode=s.live_mode and e.account_id=s.account_id
        and e.object_id=s.payout_id and e.type='payout.failed'
        and e.received_at>=v_now-interval '24 hours'
    ));

  if (v_cash->>'overdue_tenders')::bigint>0 or (v_cash->>'overdue_refunds')::bigint>0 then
    v_signals:=array_append(v_signals,'cash_custody_attention');
  end if;
  if v_overdue>0 then v_signals:=array_append(v_signals,'webhooks_overdue'); end if;
  if v_missing_folios>0 then v_signals:=array_append(v_signals,'captured_without_eligible_folios'); end if;
  if v_failing_refunds>0 or v_oldest_refund<=v_now-interval '10 minutes' then
    v_signals:=array_append(v_signals,'refund_recovery_attention');
  end if;
  if (v_health#>>'{counts,mp_fee_attention}')::bigint>0 then
    v_signals:=array_append(v_signals,'mercadopago_fee_attention');
  end if;
  if v_failed_payouts>0 then v_signals:=array_append(v_signals,'failed_payouts_last_24h'); end if;

  v_backlog:=actv_payments.payment_backlog(p_live_mode);
  v_signals:=v_signals||actv_payments.payment_backlog_signals(v_backlog);

  for v_worker in
    select worker,enabled_at,last_finished_at,last_succeeded_at,last_run_healthy
    from actv_payments.worker_health
    where live_mode=p_live_mode and enabled_at is not null order by worker
  loop
    v_last_progress:=greatest(v_worker.enabled_at,v_worker.last_succeeded_at);
    if v_last_progress<=v_now-(case v_worker.worker
      when 'stripe_reconciliation' then interval '5 minutes'
      when 'mercadopago_reconciliation' then interval '5 minutes'
      else interval '26 hours' end) then
      v_signals:=array_append(v_signals,v_worker.worker||'_stale');
    end if;
    if v_worker.last_finished_at>=v_worker.enabled_at and v_worker.last_run_healthy is false then
      v_signals:=array_append(v_signals,v_worker.worker||'_failed');
    end if;
    v_workers:=v_workers||jsonb_build_object(v_worker.worker,jsonb_build_object(
      'last_finished_at',v_worker.last_finished_at,'last_succeeded_at',v_worker.last_succeeded_at
    ));
  end loop;

  v_metrics:=jsonb_build_object(
    'webhooks_pending',(v_health#>>'{webhooks,pending}')::bigint,
    'webhooks_overdue',v_overdue,
    'webhooks_failed',(v_health#>>'{webhooks,failed}')::bigint,
    'oldest_webhook_age_seconds',(v_health#>>'{webhooks,oldest_age_seconds}')::bigint,
    'captured_without_eligible_folios',v_missing_folios,
    'refund_recovery_pending',(v_health#>>'{refund_recovery,pending}')::bigint,
    'refund_recovery_failed',v_failing_refunds,
    'oldest_pending_refund_age_seconds',floor(extract(epoch from(v_now-v_oldest_refund)))::bigint,
    'oldest_overdue_order_age_seconds',v_backlog->'oldest_provider_order_age_seconds',
    'backlog',v_backlog,
    'cash_custody',v_cash,
    'notifications_enabled',p_notify,
    'workers',v_workers,
    'failed_payouts_last_24h',v_failed_payouts,
    'mercadopago_fee_attention',(v_health#>>'{counts,mp_fee_attention}')::bigint
  );
  insert into actv_payments.health_samples values(p_live_mode,v_minute,v_signals,v_metrics)
  on conflict(live_mode,observed_minute) do update
    set signals=excluded.signals,metrics=excluded.metrics;

  -- First enrollment must surface current open incidents even when their signal
  -- set is unchanged. Do not create another incident each minute on a failed
  -- delivery; the existing delivery retry budget and health signals own it.
  -- A previously disabled pending delivery also needs a new incident on rearm.
  if coalesce(v_previous,'{}')<>v_signals or (p_notify and cardinality(v_signals)>0
    and (v_previous_notify is false or coalesce(v_previous_delivery,'disabled')='disabled')) then
    insert into actv_payments.health_incidents(live_mode,observed_at,signals,metrics,delivery_state)
      values(p_live_mode,clock_timestamp(),v_signals,v_metrics,case when p_notify then 'pending' else 'disabled' end);
  end if;

  delete from actv_payments.health_samples
    where live_mode=p_live_mode and observed_minute<v_minute-interval '7 days';
  delete from actv_payments.health_incidents
    where live_mode=p_live_mode and observed_at<v_now-interval '30 days';
end $$;


notify pgrst,'reload schema';
commit;
