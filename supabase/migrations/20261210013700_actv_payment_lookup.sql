begin;

create index actv_order_payment_lookup on actv_payments.orders(live_mode, provider_payment_id)
  where provider_payment_id is not null;
create index actv_capture_charge_lookup on actv_payments.captures(live_mode, charge_id)
  where charge_id is not null;
create index actv_folio_payment_lookup on public.inscripciones(folio_asignado)
  where actv_order_item_id is not null;
create index actv_order_event_lookup on actv_payments.orders(event_id, live_mode, created_at desc, id desc);

create function public.actv_find_admin_payment(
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
    raise exception 'Referencia de pago inválida' using errcode='22023';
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
        coalesce((select max(r.status) from actv_payments.participant_refund_requests r where r.order_id=p.id),
          (select coalesce(r.provider_status, 'requested') from actv_payments.refund_requests r where r.order_id=p.id)) as refund_status,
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

revoke all on function public.actv_find_admin_payment(uuid,boolean,text,uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.actv_find_admin_payment(uuid,boolean,text,uuid,uuid,text,integer) to service_role;

commit;
