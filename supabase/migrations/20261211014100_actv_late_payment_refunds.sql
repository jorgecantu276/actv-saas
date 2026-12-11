begin;

alter table actv_payments.refund_requests drop constraint refund_requests_reason_check,
  drop constraint refund_requests_provider_refund_id_check,
  add check (reason in ('requested_by_customer','duplicate','late_payment')),
  add check (provider_refund_id ~ '^(re_[a-zA-Z0-9]+|[1-9][0-9]{0,18})$');

create or replace function public.actv_admin_payment(p_operator uuid,p_live_mode boolean,p_order uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
  if not actv_payments.is_manager(p_operator) then raise exception 'No autorizado' using errcode='42501'; end if;
  select jsonb_build_object('id',o.id,'state',o.state,'channel',o.channel,'provider',o.payment_provider,'account_id',c.account_id,
    'charge_id',c.charge_id,'payment_id',c.provider_payment_id,'amount',c.amount,'currency',c.currency,
    'late_capture', o.channel='online' and o.expires_at<=now() and not exists (
      select 1 from public.inscripciones i join actv_payments.items x on x.id=i.actv_order_item_id
      where x.order_id=o.id),
    'mp_attempt', s.id,'mp_collector',o.mercadopago_collector_id,
    'refund_request',case when r.id is not null then jsonb_build_object('id',r.id,'requested_at',r.requested_at,
      'requested_by',coalesce(p.email,r.requested_by::text),
      'reason',r.reason,'refund_application_fee',r.refund_application_fee,
      'provider_refund_id',r.provider_refund_id,'status',r.provider_status) end,
    'adjustments',coalesce(a.adjustments,'[]'::jsonb)||coalesce(m.adjustments,'[]'::jsonb))
  into strict v_result
  from actv_payments.orders o
  left join actv_payments.captures c on c.order_id=o.id
  left join actv_payments.refund_requests r on r.order_id=o.id
  left join actv_payments.mercadopago_attempts s on s.order_id=o.id and s.payment_id=c.provider_payment_id
    and o.mercadopago_direct and o.mercadopago_payment_id=s.payment_id and s.state in ('captured','reversed')
  left join public.perfiles p on p.id=r.requested_by
  cross join lateral (
    select jsonb_agg(jsonb_build_object('id',x.reference,'kind',x.kind,'amount',x.amount,
      'status',x.state,'date',x.recorded_at) order by x.recorded_at desc) as adjustments
    from actv_payments.adjustments x
    where (x.account_id,x.live_mode,x.payment_id)=(c.account_id,c.live_mode,c.provider_payment_id)
  ) a
  cross join lateral (
    select jsonb_agg(jsonb_build_object('id',r.id,'kind','refund','amount',r.amount,
      'status','succeeded','date',r.recorded_at) order by r.recorded_at desc) as adjustments
    from actv_payments.mercadopago_refund_movements r where r.order_id=o.id
  ) m
  where o.id=p_order and o.live_mode=p_live_mode;
  return v_result;
end $$;

create or replace function public.actv_admin_begin_refund_legacy(
  p_operator uuid,p_live_mode boolean,p_order uuid,p_reason text,p_refund_application_fee boolean
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_order actv_payments.orders;
  v_request actv_payments.refund_requests;
begin
  if not actv_payments.is_manager(p_operator) then raise exception 'No autorizado' using errcode='42501'; end if;
  if p_reason is null or p_reason not in ('requested_by_customer','duplicate','late_payment')
    or p_refund_application_fee is null then raise exception 'Reembolso inválido' using errcode='22023'; end if;
  select * into strict v_order from actv_payments.orders where id=p_order and live_mode=p_live_mode for update;
  select * into v_request from actv_payments.refund_requests where order_id=p_order;
  if found then
    if (v_request.reason,v_request.refund_application_fee) is distinct from (p_reason,p_refund_application_fee)
      then raise exception 'Ya existe una solicitud con otros datos' using errcode='23514'; end if;
    return public.actv_admin_payment(p_operator,p_live_mode,p_order);
  end if;
  if (v_order.state<>'issued' and not (v_order.state='review' and v_order.channel='online'
    and v_order.expires_at<=now() and not exists (select 1 from public.inscripciones i
      join actv_payments.items x on x.id=i.actv_order_item_id where x.order_id=p_order))) or v_order.channel not in ('online','terminal') or v_order.payment_provider<>'stripe' or not exists (
    select from actv_payments.captures c where c.order_id=v_order.id
      and (c.account_id,c.live_mode,c.provider_payment_id,c.amount,c.currency)=
        (v_order.account_id,v_order.live_mode,v_order.provider_payment_id,v_order.amount,v_order.currency)
      and c.charge_id is not null
  ) then raise exception 'Orden no apta para reembolso con Stripe' using errcode='23514'; end if;
  if (v_order.state='review') is distinct from (p_reason='late_payment') then
    raise exception 'Motivo de reembolso incompatible' using errcode='23514'; end if;
  insert into actv_payments.refund_requests(order_id,requested_by,reason,refund_application_fee)
    values(p_order,p_operator,p_reason,p_refund_application_fee);
  return public.actv_admin_payment(p_operator,p_live_mode,p_order);
end $$;

create or replace function public.actv_admin_begin_refund(
  p_operator uuid,p_live_mode boolean,p_order uuid,p_reason text,p_refund_application_fee boolean
) returns jsonb language plpgsql security definer set search_path='' as $$
declare o actv_payments.orders; r actv_payments.refund_requests; detail jsonb;
begin
  perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
  if not actv_payments.is_manager(p_operator) then raise exception 'No autorizado' using errcode='42501'; end if;
  select * into strict o from actv_payments.orders where id=p_order and live_mode=p_live_mode for update;
  if exists(select 1 from actv_payments.participant_refund_requests where order_id=p_order and status not in ('failed','canceled'))
    then raise exception 'Reembolso por participante reservado' using errcode='23514'; end if;
  if o.payment_provider<>'mercadopago' then
    return public.actv_admin_begin_refund_legacy(p_operator,p_live_mode,p_order,p_reason,p_refund_application_fee);
  end if;
  detail:=public.actv_admin_payment(p_operator,p_live_mode,p_order);
  if o.live_mode or p_reason is distinct from 'late_payment' or p_refund_application_fee is distinct from false
    or detail->>'mp_attempt' is null or detail->>'mp_collector' is null
    or o.mercadopago_disputed or not (detail->>'late_capture')::boolean
    then raise exception 'Orden no apta para reembolso con Mercado Pago' using errcode='23514'; end if;
  select * into r from actv_payments.refund_requests where order_id=p_order;
  if found then return detail; end if;
  if o.state<>'review' or o.mercadopago_refunded<>0 then
    raise exception 'Orden no apta para reembolso con Mercado Pago' using errcode='23514'; end if;
  insert into actv_payments.refund_requests(order_id,requested_by,reason,refund_application_fee)
    values(p_order,p_operator,p_reason,false);
  return public.actv_admin_payment(p_operator,p_live_mode,p_order);
end $$;

create function public.actv_admin_record_mp_refund(
  p_operator uuid,p_order uuid,p_request uuid,p_refund text,p_payment text,p_status text
) returns text language plpgsql security definer set search_path='' as $$
declare o actv_payments.orders; r actv_payments.refund_requests; attempt uuid;
begin
  if not actv_payments.is_manager(p_operator) then raise exception 'No autorizado' using errcode='42501'; end if;
  select * into strict o from actv_payments.orders where id=p_order and not live_mode and mercadopago_direct for update;
  select * into strict r from actv_payments.refund_requests where id=p_request and order_id=p_order;
  select id into strict attempt from actv_payments.mercadopago_attempts where order_id=o.id and payment_id=o.mercadopago_payment_id;
  if p_payment is distinct from o.mercadopago_payment_id or p_refund is null or p_refund !~ '^[1-9][0-9]{0,18}$'
    or (r.provider_refund_id is not null and r.provider_refund_id<>p_refund)
    or p_status is null or p_status not in ('succeeded','pending') or r.reason<>'late_payment' then
    raise exception 'Reembolso incompatible' using errcode='23514'; end if;
  if p_status='succeeded' then
    perform public.actv_apply_mp_direct(attempt,p_payment,'reversed',o.amount,null,null);
  end if;
  update actv_payments.refund_requests
    set provider_refund_id=p_refund,
      provider_status=case when provider_status='succeeded' then provider_status else p_status end,
      observed_at=now()
    where id=p_request returning provider_status into p_status;
  return p_status;
end $$;

revoke all on function public.actv_admin_record_mp_refund(uuid,uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.actv_admin_record_mp_refund(uuid,uuid,uuid,text,text,text) to service_role;

commit;
