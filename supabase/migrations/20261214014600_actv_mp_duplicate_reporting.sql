begin;

alter table actv_payments.mercadopago_attempts add column capture_recorded_at timestamptz;
alter table actv_payments.mp_duplicate_refunds add column refund_recorded_at timestamptz;

create function actv_payments.record_mp_capture_time() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.capture_recorded_at is null and new.state in ('captured','reversed') then
    if tg_op='INSERT' or old.state not in ('captured','reversed') then
      new.capture_recorded_at:=now();
    end if;
  end if;
  return new;
end $$;

create trigger record_mp_capture_time before insert or update of state
on actv_payments.mercadopago_attempts
for each row execute function actv_payments.record_mp_capture_time();

create function actv_payments.record_mp_duplicate_refund_time() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.refund_recorded_at is null and new.status='succeeded' then
    if tg_op='INSERT' or old.status<>'succeeded' then
      new.refund_recorded_at:=now();
    end if;
  end if;
  return new;
end $$;

create trigger record_mp_duplicate_refund_time before insert or update of status
on actv_payments.mp_duplicate_refunds
for each row execute function actv_payments.record_mp_duplicate_refund_time();

revoke all on function actv_payments.record_mp_capture_time(),actv_payments.record_mp_duplicate_refund_time()
  from public,anon,authenticated,service_role;

-- These movements are financial only. The canonical capture and order still govern fulfillment.
-- Historical attempts and refund requests predate observation timestamps. Flag their known dates.
create view actv_payments.mp_duplicate_movements as
  select movement.id,movement.kind,o.id as order_id,o.event_id,o.live_mode,o.amount,o.currency,
    movement.state,movement.recorded_at,movement.date_is_estimated
  from actv_payments.mercadopago_attempts a
  join actv_payments.orders o on o.id=a.order_id
  left join actv_payments.mp_duplicate_refunds r on r.attempt_id=a.id
  cross join lateral (
    select a.payment_id,'duplicate_charge','captured',coalesce(a.capture_recorded_at,a.created_at),a.capture_recorded_at is null
    union all
    select r.provider_refund_id,'duplicate_refund','succeeded',coalesce(r.refund_recorded_at,r.requested_at),r.refund_recorded_at is null
    where r.status='succeeded' and r.provider_refund_id is not null
  ) movement(id,kind,state,recorded_at,date_is_estimated)
  where o.mercadopago_direct and a.payment_id<>o.mercadopago_payment_id and a.state in ('captured','reversed');

revoke all on actv_payments.mp_duplicate_movements from public,anon,authenticated,service_role;

create or replace function public.actv_list_admin_outflows(
  p_operator uuid,p_live_mode boolean,p_from date,p_to date,p_offset integer
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_from timestamptz:=p_from::timestamp at time zone 'America/Matamoros';
  v_until timestamptz:=(p_to+1)::timestamp at time zone 'America/Matamoros';
begin
  if not actv_payments.is_manager(p_operator) then raise exception 'No autorizado' using errcode='42501'; end if;
  if p_live_mode is null or p_from is null or p_to is null or p_to<p_from or p_to-p_from>92
    or p_offset is null or p_offset<0 then
    raise exception 'Filtro de pagos inválido' using errcode='22023';
  end if;
  return (
    with movements as (
      select a.reference as id,a.kind,a.amount,a.currency,a.state,a.recorded_at,
        o.id as order_id,e.nombre_carrera as label,o.channel,false as date_is_estimated
      from actv_payments.adjustments a
      join actv_payments.orders o on (o.account_id,o.live_mode,o.provider_payment_id)=(a.account_id,a.live_mode,a.payment_id)
      join public.eventos e on e.id=o.event_id
      where a.live_mode=p_live_mode and a.recorded_at>=v_from and a.recorded_at<v_until
      union all
      select m.id::text,'refund',m.amount,o.currency,'succeeded',m.recorded_at,o.id,e.nombre_carrera,o.channel,false
      from actv_payments.mercadopago_refund_movements m
      join actv_payments.orders o on o.id=m.order_id join public.eventos e on e.id=o.event_id
      where o.live_mode=p_live_mode and m.recorded_at>=v_from and m.recorded_at<v_until
      union all
      select m.request_id::text,'refund',m.amount,o.currency,'succeeded',m.recorded_at,o.id,e.nombre_carrera,o.channel,false
      from actv_payments.cash_refund_movements m join actv_payments.participant_refund_requests r on r.id=m.request_id
      join actv_payments.orders o on o.id=r.order_id join public.eventos e on e.id=o.event_id
      where o.live_mode=p_live_mode and m.recorded_at>=v_from and m.recorded_at<v_until
      union all
      select s.payout_id,'payout',s.amount,s.currency,s.state,s.recorded_at,null,g.name,null,false
      from actv_payments.settlements s
      join actv_payments.accounts a on (a.account_id,a.live_mode)=(s.account_id,s.live_mode)
      join actv_payments.organizers g on a.organizer_id=g.id
      where s.live_mode=p_live_mode and s.recorded_at>=v_from and s.recorded_at<v_until
      union all
      select m.id,m.kind,m.amount,m.currency,m.state,m.recorded_at,m.order_id,e.nombre_carrera,'online',m.date_is_estimated
      from actv_payments.mp_duplicate_movements m join public.eventos e on e.id=m.event_id
      where m.live_mode=p_live_mode and m.recorded_at>=v_from and m.recorded_at<v_until
    ), page as (
      select * from movements order by recorded_at desc,kind,id desc offset p_offset limit 26
    ), rows as (
      select * from page order by recorded_at desc,kind,id desc limit 25
    )
    select jsonb_build_object('rows',
      coalesce((select jsonb_agg(to_jsonb(r) order by r.recorded_at desc,r.kind,r.id desc) from rows r),'[]'::jsonb),
      'hasMore',(select count(*)>25 from page))
  );
end $$;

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
    raise exception 'Filtro de pagos inválido' using errcode='22023';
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
        coalesce((select max(r.status) from actv_payments.participant_refund_requests r where r.order_id=p.id),a.refund_status,p.provider_status,
          case when p.refund_requested_at is not null then 'requested' end) as refund_status,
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

commit;
