begin;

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
  -- Follow the same order-then-event lock order as capture and issuance.
  perform from public.eventos where id=v_order.event_id for share;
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
  if exists(select from actv_payments.event_lifecycle where event_id=v_order.event_id and sales_paused) then
    raise exception 'Las ventas de esta carrera están pausadas' using errcode='23514'; end if;
  perform 1 from actv_payments.sales_control where singleton and not paused for share;
  if not found then raise exception 'Ventas pausadas: no se autorizan nuevos intentos' using errcode='P0001'; end if;
  if v_order.expires_at<=clock_timestamp() then raise exception 'Reserva vencida' using errcode='23514'; end if;
  insert into actv_payments.provider_attempts(order_id,kind,attempt) values(p_order_id,p_kind,p_attempt);
  return true;
end $$;

create or replace function public.actv_begin_mp_direct(p_order_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_order actv_payments.orders; v_attempt actv_payments.mercadopago_attempts;
begin
  select * into strict v_order from actv_payments.orders where id=p_order_id for update;
  -- Follow the same order-then-event lock order as capture and issuance.
  perform from public.eventos where id=v_order.event_id for share;
  if not v_order.mercadopago_direct then raise exception 'Pedido incompatible' using errcode='23514'; end if;
  select * into v_attempt from actv_payments.mercadopago_attempts
    where order_id=p_order_id and state in ('processing','action_required');
  if found then return to_jsonb(v_attempt) || jsonb_build_object('send',false); end if;
  if v_order.state<>'pending' or v_order.expires_at<=clock_timestamp() then
    raise exception 'Reserva vencida' using errcode='23514'; end if;
  if exists(select from actv_payments.event_lifecycle where event_id=v_order.event_id and sales_paused) then
    raise exception 'Las ventas de esta carrera están pausadas' using errcode='23514'; end if;
  perform 1 from actv_payments.sales_control where singleton and not paused for share;
  if not found then raise exception 'Ventas pausadas' using errcode='23514'; end if;
  insert into actv_payments.mercadopago_attempts(order_id,checked_at) values(p_order_id,now()) returning * into v_attempt;
  return to_jsonb(v_attempt) || jsonb_build_object('send',true);
end $$;

create function public.actv_guest_payment_receipt(p_order_id uuid,p_status_token uuid,p_live_mode boolean)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'orderId',o.id,'provider',o.payment_provider,'currency',c.currency,'paidAt',c.captured_at,
    'captured',(financial.info->>'captured')::bigint,
    'refunded',(financial.info->>'refunded')::bigint,
    'pendingRefund',(financial.info->>'pending')::bigint,
    'admission',case when l.phase='cancelled' then 'cancelled' when l.phase='postponed' then 'postponed'
      when o.state='review' then 'review' when o.state='voided' then 'voided' else 'active' end,
    'items',coalesce((select jsonb_agg(jsonb_build_object(
      'folio',r.folio_asignado,'name',i.name,'amount',i.amount,
      'entryAllowed',coalesce(actv_payments.registration_entry_allowed(r.id),false)
    ) order by i.number)
    from actv_payments.items i left join public.inscripciones r on r.actv_order_item_id=i.id
    where i.order_id=o.id),'[]'::jsonb)
  )
  from actv_payments.orders o join actv_payments.captures c on c.order_id=o.id
  left join actv_payments.event_lifecycle l on l.event_id=o.event_id
  cross join lateral (select actv_payments.financial_order_state(o.id) as info) financial
  where o.id=p_order_id and o.status_token=p_status_token and o.channel='online'
    and o.live_mode=p_live_mode and c.live_mode=p_live_mode;
$$;
revoke all on function public.actv_guest_payment_receipt(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.actv_guest_payment_receipt(uuid,uuid,boolean) to service_role;

create index actv_orders_confirmed_online_buyer
  on actv_payments.orders (lower(buyer_email),live_mode,created_at desc,id desc)
  where channel='online' and state in ('issued','voided');

create function public.actv_my_online_orders(p_live_mode boolean,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare email text := actv_payments.verified_email(auth.uid());
begin
  if email is null then raise insufficient_privilege; end if;
  if p_live_mode is null or p_offset is null or p_offset not between 0 and 100000 then
    raise exception 'Página de pedidos inválida' using errcode='22023'; end if;
  return (
    with owned as (
      select o.id,o.state,o.created_at,o.status_token,
        coalesce(o.acceptance_context#>>'{event,name}',e.nombre_carrera) as event_name
      from actv_payments.orders o join public.eventos e on e.id=o.event_id
      where o.channel='online' and o.live_mode=p_live_mode and lower(o.buyer_email)=email
        and o.state in ('pending','review','issued','voided')
      order by o.created_at desc,o.id desc offset p_offset limit 11
    ) select jsonb_build_object(
      'orders',coalesce((select jsonb_agg(jsonb_build_object(
        'event_name',o.event_name,'status',o.state,'created_at',o.created_at,
        'status_path','/registro/estado?orden='||o.id||'#token='||o.status_token
      ) order by o.created_at desc,o.id desc) from (select * from owned order by created_at desc,id desc limit 10) o),'[]'::jsonb),
      'has_more',(select count(*)>10 from owned)
    )
  );
end $$;
revoke all on function public.actv_my_online_orders(boolean,integer) from public,anon,authenticated,service_role;
grant execute on function public.actv_my_online_orders(boolean,integer) to authenticated;

notify pgrst,'reload schema';
commit;
