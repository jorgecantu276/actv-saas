begin;

alter table actv_payments.orders add column stripe_elements boolean not null default false,
  add constraint actv_stripe_elements_channel check (not stripe_elements or
    (payment_provider='stripe' and channel='online' and provider_session_id is null));

alter table actv_payments.provider_attempts drop constraint provider_attempts_kind_check;
alter table actv_payments.provider_attempts add constraint provider_attempts_kind_check
  check(kind in ('checkout','online_intent','terminal_intent','terminal_reader'));

create or replace function actv_payments.order_json(p_order uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object(
    'order_id',o.id,'created_at',o.created_at,'status_token',o.status_token,'channel',o.channel,'state',o.state,
    'amount',o.amount,'currency',o.currency,'account_id',o.account_id,'live_mode',o.live_mode,
    'reader_id',o.reader_id,'expires_at',o.expires_at,'provider_session_id',o.provider_session_id,
    'provider_payment_id',o.provider_payment_id,'event_id',o.event_id,'buyer_email',o.buyer_email,
    'provider',o.payment_provider,'mercadopago_collector_id',o.mercadopago_collector_id,
    'provider_preference_id',o.mercadopago_preference_id,'mercadopago_payment_id',o.mercadopago_payment_id,
    'mercadopago_claim_id',o.mercadopago_claim_id,'stripe_elements',o.stripe_elements,
    'application_fee_amount',o.application_fee_amount,
    'items',(select jsonb_agg(jsonb_build_object('name',i.name,'amount',i.amount) order by i.number)
             from actv_payments.items i where i.order_id=o.id),
    'registrations',coalesce((select jsonb_agg(jsonb_build_object(
        'id',r.id,'created_at',r.created_at,'folio_asignado',r.folio_asignado,
        'monto_pagado',r.monto_pagado,'paquete_comprado',r.paquete_comprado) order by i.number)
      from actv_payments.items i join public.inscripciones r on r.actv_order_item_id=i.id
      where i.order_id=o.id and o.state='issued' and r.actv_eligible),'[]'::jsonb)
  )
  from actv_payments.orders o where o.id=p_order
$$;

create function public.actv_reserve_stripe_elements(p_event_id uuid,p_request_id uuid,
  p_items jsonb,p_buyer_email text,p_live_mode boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_order actv_payments.orders;
begin
  if p_live_mode is null then raise exception 'Modo de pago requerido' using errcode='22023'; end if;
  v_id:=(public.actv_create_order(p_event_id,p_request_id,'online',p_items,null,false,p_buyer_email,p_live_mode)
    ->>'order_id')::uuid;
  select * into strict v_order from actv_payments.orders where id=v_id for update;
  if v_order.stripe_elements then return actv_payments.order_json(v_id); end if;
  if v_order.state<>'pending' or v_order.provider_session_id is not null or v_order.provider_payment_id is not null
    or exists(select 1 from actv_payments.provider_attempts where order_id=v_id) then
    raise exception 'El pedido ya tiene otro flujo de pago' using errcode='23514'; end if;
  update actv_payments.orders set stripe_elements=true where id=v_id;
  return actv_payments.order_json(v_id);
end $$;

-- The random guest request ID is a bearer credential for its integrated reservation.
create function public.actv_recover_stripe_elements(p_request_id uuid,p_event_id uuid,p_live_mode boolean)
returns jsonb language sql stable security definer set search_path='' as $$
  select actv_payments.order_json(o.id) from actv_payments.orders o
  where o.request_id=p_request_id and o.event_id=p_event_id and o.stripe_elements and o.live_mode=p_live_mode
$$;

create or replace function public.actv_authorize_provider_attempt(p_order_id uuid,p_kind text,p_attempt text)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_order actv_payments.orders; v_at timestamptz;
begin
  if p_kind is null or p_kind not in ('checkout','online_intent','terminal_intent','terminal_reader')
    or p_attempt is null or length(p_attempt) not between 1 and 100
    or (p_kind in ('checkout','online_intent','terminal_intent') and p_attempt<>'canonical')
    or (p_kind='terminal_reader' and p_attempt<>'initial'
      and p_attempt !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$') then
    raise exception 'Intento inválido' using errcode='22023'; end if;
  select * into strict v_order from actv_payments.orders where id=p_order_id for update;
  if v_order.state<>'pending' or v_order.payment_provider<>'stripe'
    or (p_kind in ('checkout','online_intent') and v_order.channel<>'online')
    or (p_kind in ('terminal_intent','terminal_reader') and v_order.channel<>'terminal')
    or (p_kind='checkout' and v_order.stripe_elements)
    or (p_kind='online_intent' and not v_order.stripe_elements) then
    raise exception 'Pedido incompatible' using errcode='23514'; end if;
  select authorized_at into v_at from actv_payments.provider_attempts
    where order_id=p_order_id and kind=p_kind and attempt=p_attempt;
  if found then
    if v_at>clock_timestamp() or v_at<=clock_timestamp()-interval '23 hours' then
      raise exception 'Ventana de recuperación cerrada' using errcode='23514'; end if;
    return true;
  end if;
  perform 1 from actv_payments.sales_control where singleton and not paused for share;
  if not found then raise exception 'Ventas pausadas: no se autorizan nuevos intentos' using errcode='P0001'; end if;
  if v_order.expires_at<=clock_timestamp() then
    raise exception 'Reserva vencida' using errcode='23514'; end if;
  insert into actv_payments.provider_attempts(order_id,kind,attempt) values(p_order_id,p_kind,p_attempt);
  return true;
end $$;

create function public.actv_attach_stripe_elements(p_order_id uuid,p_account_id text,p_live_mode boolean,p_payment_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_order actv_payments.orders;
begin
  select * into strict v_order from actv_payments.orders where id=p_order_id for update;
  if not v_order.stripe_elements or v_order.account_id is distinct from p_account_id
    or v_order.live_mode is distinct from p_live_mode or p_payment_id is null
    or p_payment_id !~ '^pi_[A-Za-z0-9_]+$'
    or (v_order.provider_payment_id is not null and v_order.provider_payment_id<>p_payment_id) then
    raise exception 'Intento de Stripe incompatible' using errcode='23514'; end if;
  if v_order.provider_payment_id is null and v_order.state='pending' then
    update actv_payments.orders set provider_payment_id=p_payment_id where id=p_order_id;
  end if;
  return actv_payments.order_json(p_order_id);
end $$;

create or replace function public.actv_confirm_stripe(
  p_order_id uuid,p_account_id text,p_live_mode boolean,p_payment_id text,p_amount bigint,p_currency text,
  p_session_id text default null,p_charge_id text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_order actv_payments.orders;
  v_capture actv_payments.captures;
begin
  select * into strict v_order from actv_payments.orders where id=p_order_id for update;
  if p_amount is distinct from v_order.amount or lower(p_currency) is distinct from v_order.currency
    or p_payment_id is null or p_charge_id is null or p_charge_id !~ '^ch_[A-Za-z0-9_]+$'
    or (v_order.stripe_elements and (p_session_id is not null or v_order.provider_payment_id is distinct from p_payment_id))
    or (v_order.channel='online' and not v_order.stripe_elements and
      (p_session_id is null or v_order.provider_session_id is distinct from p_session_id))
    or (v_order.channel='terminal' and v_order.provider_payment_id is distinct from p_payment_id) then
    raise exception 'El cargo no coincide con el pedido';
  end if;
  perform public.actv_attach_provider(p_order_id,p_account_id,p_live_mode,p_session_id,p_payment_id);
  insert into actv_payments.captures(order_id,account_id,live_mode,provider_payment_id,charge_id,amount,currency)
    values(p_order_id,p_account_id,p_live_mode,p_payment_id,p_charge_id,p_amount,lower(p_currency))
    on conflict(order_id) do nothing;
  select * into strict v_capture from actv_payments.captures where order_id=p_order_id;
  if v_capture.charge_id is distinct from p_charge_id then raise exception 'Cargo duplicado o incompatible'; end if;
  return actv_payments.issue(p_order_id);
end $$;

create function public.actv_close_stripe_elements(p_order_id uuid,p_account_id text,p_live_mode boolean,p_payment_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  update actv_payments.orders o set state='closed' where o.id=p_order_id and o.stripe_elements
    and o.account_id=p_account_id and o.live_mode=p_live_mode and o.state='pending'
    and o.provider_payment_id is not distinct from p_payment_id
    and not exists(select 1 from actv_payments.captures c where c.order_id=o.id);
  return actv_payments.order_json(p_order_id);
end $$;

create function public.actv_claim_stripe_elements_check(p_order_id uuid)
returns boolean language sql security definer set search_path='' as $$
  with claimed as (
    update actv_payments.orders set checked_at=now() where id=p_order_id and stripe_elements and state='pending'
      and (checked_at is null or checked_at<now()-interval '8 seconds') returning id
  ) select exists(select 1 from claimed)
$$;

create or replace function public.actv_pending_stripe_orders(p_live_mode boolean,p_limit integer)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('order_id',o.id,'channel',o.channel,'state',o.state,
    'account_id',o.account_id,'live_mode',o.live_mode,'provider_session_id',o.provider_session_id,
    'provider_payment_id',o.provider_payment_id,'stripe_elements',o.stripe_elements,'expires_at',o.expires_at)
    order by o.checked_at nulls first,o.created_at,o.id),'[]'::jsonb)
  from (
    select * from actv_payments.orders
    where live_mode=p_live_mode and state='pending' and payment_provider='stripe'
      and (coalesce(provider_session_id,provider_payment_id) is not null or (stripe_elements and expires_at<=now()))
      and (checked_at is null or checked_at<now()-interval '30 seconds')
    order by checked_at nulls first,created_at,id limit greatest(0,least(coalesce(p_limit,0),20))
  ) o
$$;

revoke all on function public.actv_reserve_stripe_elements(uuid,uuid,jsonb,text,boolean),
  public.actv_recover_stripe_elements(uuid,uuid,boolean),public.actv_attach_stripe_elements(uuid,text,boolean,text),
  public.actv_close_stripe_elements(uuid,text,boolean,text),public.actv_claim_stripe_elements_check(uuid)
  from public,anon,authenticated;
grant execute on function public.actv_reserve_stripe_elements(uuid,uuid,jsonb,text,boolean),
  public.actv_recover_stripe_elements(uuid,uuid,boolean),public.actv_attach_stripe_elements(uuid,text,boolean,text),
  public.actv_close_stripe_elements(uuid,text,boolean,text),public.actv_claim_stripe_elements_check(uuid)
  to service_role;

commit;
