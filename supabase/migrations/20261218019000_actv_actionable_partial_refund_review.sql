begin;

-- A settled partial refund still uses the historical review state to keep
-- adjusted receipt and issuance behavior intact. It is actionable only if
-- the authoritative financial, item and registration records disagree or
-- another recovery obligation is outstanding.
create function actv_payments.settled_partial_refund(p_order uuid) returns boolean
language sql stable set search_path='' as $$
  select coalesce((
    select (f.value->>'hold')::boolean is false
      and (f.value->>'pending')::bigint=0
      and (f.value->>'captured')::bigint=o.amount
      and (f.value->>'refunded')::bigint between 1 and o.amount-1
      and not exists (select from actv_payments.event_lifecycle l
        where l.event_id=o.event_id and l.phase='cancelled')
      and o.item_count=(select count(*) from actv_payments.items i where i.order_id=o.id)
      and exists(select from actv_payments.participant_refund_requests q
        where q.order_id=o.id and q.participant_scoped and q.status='succeeded')
      and (f.value->>'refunded')::bigint=(select coalesce(sum(q.amount),0)
        from actv_payments.participant_refund_requests q
        where q.order_id=o.id and q.participant_scoped and q.status='succeeded')
      and (f.value->>'refunded')::bigint=(select coalesce(sum(i.refunded_minor),0)
        from actv_payments.financial_item_state(o.id) i)
      and not exists(select from actv_payments.financial_item_state(o.id) i
        left join public.inscripciones r on r.actv_order_item_id=i.item_id
        where r.id is null or r.actv_eligible is distinct from i.eligible
          or (not i.eligible and i.refunded_minor=0))
      and not exists(select from actv_payments.mercadopago_attempts a
        left join actv_payments.mp_duplicate_refunds r on r.attempt_id=a.id
        where a.order_id=o.id and a.payment_id<>o.mercadopago_payment_id
          and a.state in ('captured','reversed') and r.status is distinct from 'succeeded')
      and exists(select from actv_payments.financial_item_state(o.id) i where i.eligible)
    from actv_payments.orders o
    cross join lateral actv_payments.financial_order_state(o.id) f(value)
    where o.id=p_order and o.state='review'
  ),false)
$$;

create function actv_payments.actionable_payment_reviews(p_live_mode boolean)
returns table(order_id uuid,created_at timestamptz)
language sql stable set search_path='' as $$
  select o.id,o.created_at from actv_payments.orders o
  where o.live_mode=p_live_mode and o.state='review'
    and not actv_payments.settled_partial_refund(o.id)
$$;

revoke all on function actv_payments.settled_partial_refund(uuid),actv_payments.actionable_payment_reviews(boolean)
  from public,anon,authenticated,service_role;

create or replace function actv_payments.payment_backlog(p_live_mode boolean)
returns jsonb language sql stable set search_path='' as $$
  with expired as (
    select * from actv_payments.expired_payment_orders(p_live_mode)
  ), reviews as (
    select created_at from actv_payments.actionable_payment_reviews(p_live_mode)
  ), mp_attempts as (
    select * from actv_payments.overdue_mp_attempts(p_live_mode)
  )
  select jsonb_build_object(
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
$$;

create or replace function public.actv_payment_incident_page(p_live_mode boolean,p_offset integer,p_limit integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_queue jsonb;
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
  with flags as (
    select order_id,true as expired,false as review,false as mp_pending,false as mp_unmatched
      from actv_payments.expired_payment_orders(p_live_mode) where provider_reference
    union all
    select order_id,false,true,false,false from actv_payments.actionable_payment_reviews(p_live_mode)
    union all
    select order_id,false,false,true,last_lookup_error='mercadopago_payment_not_found'
      from actv_payments.overdue_mp_attempts(p_live_mode)
  ), cases as (
    select order_id,bool_or(expired) as expired,bool_or(review) as review,
      bool_or(mp_pending) as mp_pending,coalesce(bool_or(mp_unmatched),false) as mp_unmatched
      from flags group by order_id
  ), sample as (
    select cases.*,o.created_at,o.payment_provider,
      coalesce(o.acceptance_context#>>'{event,name}',e.nombre_carrera) as event_name,
      o.amount,o.currency
      from cases join actv_payments.orders o on o.id=cases.order_id
      join public.eventos e on e.id=o.event_id
      order by o.created_at,cases.order_id offset p_offset limit p_limit
  )
  select jsonb_build_object('total',(select count(*) from cases),'offset',p_offset,'limit',p_limit,
    'orders',coalesce((select jsonb_agg(to_jsonb(s) order by s.created_at,s.order_id) from sample s),'[]'::jsonb))
    into v_queue;
  return actv_payments.payment_health(p_live_mode)||jsonb_build_object(
    'backlog',actv_payments.payment_backlog(p_live_mode),'backlog_queue',v_queue,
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
end $$;
notify pgrst,'reload schema';
commit;
