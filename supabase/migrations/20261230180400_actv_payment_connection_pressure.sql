-- Reduce time holding a race lock without relaxing serialization or eligibility checks.
begin;

-- Reuse query plans, never financial results. The same refund, dispute and hold
-- predicates run on every invocation, including late notifications and reversals.
CREATE OR REPLACE FUNCTION actv_payments.financial_order_state_previous(p_order uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return (
 with c as (select c.*,o.mercadopago_refunded,o.mercadopago_disputed from actv_payments.captures c
 join actv_payments.orders o on o.id=c.order_id where c.order_id=p_order),
 a as (select coalesce(sum(a.amount) filter(where a.kind='refund' and a.state='succeeded'),0) refunded,
 coalesce(bool_or(a.kind='dispute' and a.state not in ('won','warning_closed','warning_needs_response','warning_under_review')),false) disputed,
 coalesce(bool_or(a.kind='refund' and a.state in ('pending','requires_action')),false) pending,
 coalesce(bool_or(a.kind='refund' and a.state='succeeded' and not exists (
 select 1 from actv_payments.participant_refund_requests r where r.order_id=p_order
 and r.provider_refund_id=a.reference and r.amount=a.amount and r.participant_scoped)),false) unmapped
 from c join actv_payments.adjustments a on (a.account_id,a.live_mode,a.payment_id)=(c.account_id,c.live_mode,c.provider_payment_id)),
 r as (select coalesce(sum(amount) filter(where status='succeeded'),0) refunded,
 coalesce(sum(amount) filter(where status in ('requested','pending','requires_action')),0) pending,
 coalesce(bool_or(status='succeeded' and not participant_scoped),false) whole
 from actv_payments.participant_refund_requests where order_id=p_order)
 select jsonb_build_object('captured',coalesce(c.amount,0),'refunded',
 coalesce(case when c.shift_id is not null then r.refunded when c.account_id is null then c.mercadopago_refunded else a.refunded end,0),
 'pending',r.pending,'hold',c.order_id is null or r.pending>0 or r.whole or a.pending or a.disputed or a.unmapped
 or coalesce(c.mercadopago_disputed,false) or coalesce(c.mercadopago_refunded,0)>0)
 from (select 1) x left join c on true cross join a cross join r
  );
end $function$;

CREATE OR REPLACE FUNCTION actv_payments.financial_order_state(p_order uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return (
 select case when o.mercadopago_direct then jsonb_build_object(
   'captured',coalesce(c.amount,0),'refunded',o.mercadopago_refunded,'pending',r.pending,
   'hold',c.order_id is null or o.mercadopago_disputed or r.whole or o.mercadopago_refunded<>r.mapped)
 else actv_payments.financial_order_state_previous(p_order) end
 from actv_payments.orders o left join actv_payments.captures c on c.order_id=o.id
 cross join lateral (
   select coalesce(sum(amount) filter(where status='succeeded' and provider_refund_id is not null),0) mapped,
     coalesce(sum(amount) filter(where status in ('requested','pending','requires_action')),0) pending,
     coalesce(bool_or(not participant_scoped and status not in ('failed','canceled')),false) whole
   from actv_payments.participant_refund_requests where order_id=o.id
 ) r where o.id=p_order
  );
end $function$;

CREATE OR REPLACE FUNCTION actv_payments.issue(p_order uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_order actv_payments.orders;
  v_event public.eventos;
  v_item actv_payments.items;
  v_next bigint;
  v_base bigint;
  v_folio text;
  v_athlete uuid;
begin
  select * into strict v_order from actv_payments.orders where id=p_order for update;
  select * into strict v_event from public.eventos where id=v_order.event_id for update;
  -- The same event lock protects cancellation, the capacity check and folio allocation.
  if exists(select 1 from actv_payments.event_lifecycle where event_id=v_order.event_id and phase='cancelled') then
    perform actv_payments.refresh_eligibility(p_order);
    return actv_payments.order_json(p_order);
  end if;
  if v_order.state='issued' or v_order.state='voided'
    or exists(select from actv_payments.items i where i.order_id=p_order
      and (select true from public.inscripciones r where r.actv_order_item_id=i.id))
  then return actv_payments.order_json(p_order); end if;
  if not actv_payments.refresh_financial_eligibility(p_order) then return actv_payments.order_json(p_order); end if;
  if v_event.activo is distinct from true
    or actv_payments.used(v_order.event_id,p_order)+v_order.item_count>coalesce(v_event.cupo_maximo,0)
    or exists(select from actv_payments.items i where i.order_id=p_order
      and case when i.athlete_id is not null then (
        select true from public.inscripciones r
        where r.atleta_id=i.athlete_id and r.evento_id=v_order.event_id
          and r.actv_eligible is distinct from false limit 1
      ) else false end)
  then
    update actv_payments.orders set state='review' where id=p_order;
    return actv_payments.order_json(p_order);
  end if;
  select next_folio into v_next from actv_payments.events where event_id=v_order.event_id;
  if v_next is null then
    -- Match the legacy relay base. Seed once, then advance the locked counter.
    select greatest(coalesce(v_event.folio_inicial,1),coalesce(max(substring(folio_asignado from '^[0-9]{1,14}')::bigint)+1,1))
    into v_next from public.inscripciones where evento_id=v_order.event_id;
  end if;
  for v_item in select * from actv_payments.items where order_id=p_order order by number loop
    if not v_order.relay or v_item.number=1 then v_base:=v_next; v_next:=v_next+1; end if;
    v_folio:=lpad(v_base::text,greatest(3,length(v_base::text)),'0');
    if v_order.relay then v_folio:=v_folio||'-'||chr(64+v_item.number); end if;
    v_athlete:=v_item.athlete_id;
    if v_athlete is null then
      insert into public.atletas(nombre,apellido,telefono,telefono_emergencia,talla_playera)
      values(v_item.participant->>'nombre',v_item.participant->>'apellido',v_item.participant->>'telefono',
        v_item.participant->>'telefono_emergencia',v_item.participant->>'talla_playera') returning id into v_athlete;
      update actv_payments.items set athlete_id=v_athlete where id=v_item.id;
    end if;
    insert into public.inscripciones(atleta_id,evento_id,folio_asignado,monto_pagado,metodo_pago,paquete_comprado,
      usuario_id,actv_order_item_id,actv_eligible)
    values(v_athlete,v_order.event_id,v_folio,v_item.amount::numeric/100,
      case when v_order.channel='cash' then 'efectivo' else 'tarjeta' end,v_item.name,v_order.operator,v_item.id,true);
  end loop;
  update actv_payments.events set next_folio=v_next where event_id=v_order.event_id;
  update actv_payments.orders set state='issued' where id=p_order;
  return actv_payments.order_json(p_order);
end $function$;

CREATE OR REPLACE FUNCTION actv_payments.issue_financial(p_order uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  return actv_payments.issue(p_order);
end $function$;

-- The guest receipt and the staff scanner share these admission checks.
CREATE OR REPLACE FUNCTION actv_payments.financial_item_state_previous(p_order uuid)
 RETURNS TABLE(item_id uuid, eligible boolean, refunded_minor bigint, mapped boolean)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
 return query
 select i.id,not coalesce((s.j->>'hold')::boolean,true) and not exists(
 select 1 from actv_payments.participant_refund_requests r where r.order_id=p_order
 and i.id=any(r.item_ids) and (r.status='succeeded' and (
 exists(select 1 from actv_payments.cash_refund_movements m where m.request_id=r.id)
 or exists(select 1 from actv_payments.captures c join actv_payments.adjustments a
 on (a.account_id,a.live_mode,a.payment_id)=(c.account_id,c.live_mode,c.provider_payment_id)
 where c.order_id=p_order and a.reference=r.provider_refund_id and a.kind='refund' and a.state='succeeded')))),
 case when exists(select 1 from actv_payments.participant_refund_requests r where r.order_id=p_order
 and i.id=any(r.item_ids) and r.status='succeeded') then i.amount else 0 end,
 exists(select 1 from actv_payments.participant_refund_requests r where r.order_id=p_order and i.id=any(r.item_ids))
 from actv_payments.items i cross join lateral(select actv_payments.financial_order_state(p_order) j) s where i.order_id=p_order;
end $function$;

CREATE OR REPLACE FUNCTION actv_payments.financial_item_state(p_order uuid)
 RETURNS TABLE(item_id uuid, eligible boolean, refunded_minor bigint, mapped boolean)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
 return query
 select f.* from actv_payments.financial_item_state_previous(p_order) f
 where not exists(select 1 from actv_payments.orders where id=p_order and mercadopago_direct)
 union all
 select i.id, not (s.j->>'hold')::boolean and not r.blocked,
   case when r.refunded then i.amount else 0 end,r.mapped
 from actv_payments.items i join actv_payments.orders o on o.id=i.order_id and o.mercadopago_direct
 cross join lateral(select actv_payments.financial_order_state(o.id) j) s
 cross join lateral (
   select count(*)>0 mapped,coalesce(bool_or(status not in ('failed','canceled')),false) blocked,
     coalesce(bool_or(status='succeeded' and provider_refund_id is not null),false) refunded
   from actv_payments.participant_refund_requests where order_id=o.id and i.id=any(item_ids)
 ) r where i.order_id=p_order;
end $function$;

CREATE OR REPLACE FUNCTION actv_payments.registration_entry_allowed(p_registration uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return (
 select exists(
    select 1 from public.inscripciones r
    join public.eventos e on e.id=r.evento_id
    where r.id=p_registration and nullif(btrim(r.folio_asignado),'') is not null
      and not exists(select 1 from actv_payments.event_lifecycle l where l.event_id=r.evento_id and l.phase='cancelled')
      and ((r.actv_order_item_id is null and r.actv_eligible is null and r.monto_pagado::text ~ '^[0-9]+([.][0-9]+)?$')
        or exists(select 1 from actv_payments.items i cross join lateral actv_payments.financial_item_state(i.order_id) f
          where i.id=r.actv_order_item_id and f.item_id=i.id and f.eligible))
  )
  );
end $function$;

CREATE OR REPLACE FUNCTION actv_payments.race_information(p_event_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return (
 select jsonb_build_object(
    'slug', coalesce(c.slug, e.id::text),
    'name', e.nombre_carrera,
    'date', e.fecha,
    'distance', e.distancia,
    'description', e.descripcion,
    'image_url', nullif(btrim(e.imagen_evento), ''),
    'venue', logistics.venue,
    'start_time', left(logistics.start_time::text, 5),
    'pickup_details', logistics.pickup_details,
    'phase', coalesce(lifecycle.phase, 'scheduled'),
    'sales_paused', coalesce(lifecycle.sales_paused, false),
    'public_message', coalesce(lifecycle.public_message, '')
  )
  from public.eventos e
  join actv_payments.events c on c.event_id=e.id
  left join actv_payments.race_logistics logistics on logistics.event_id=e.id
  left join actv_payments.event_lifecycle lifecycle on lifecycle.event_id=e.id
  where e.id=p_event_id
  );
end $function$;

CREATE OR REPLACE FUNCTION public.actv_guest_payment_receipt(p_order_id uuid, p_status_token uuid, p_live_mode boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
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
  cross join lateral (select actv_payments.financial_order_state(o.id) as info offset 0) financial
  where o.id=p_order_id and o.status_token=p_status_token and o.channel='online'
    and o.live_mode=p_live_mode and c.live_mode=p_live_mode
  );
end $function$;

-- Private guest read. Authorize first, then derive the race from the validated
-- order. Nothing from a URL chooses the race or payment provider.
create or replace function public.actv_guest_checkout_status(p_order_id uuid,p_status_token uuid,p_live_mode boolean)
returns jsonb language plpgsql stable security definer set search_path=''
as $function$
declare
  o jsonb;
  receipt jsonb;
  participants jsonb;
begin
  o:=public.actv_order_status(p_order_id,p_status_token,null);
  if p_live_mode is null or (o->>'live_mode')::boolean is distinct from p_live_mode
    or o->>'channel' is distinct from 'online' then
    raise exception 'Pedido no disponible' using errcode='P0002';
  end if;
  if o->>'state' not in ('pending','closed') then
    receipt:=public.actv_guest_payment_receipt(p_order_id,p_status_token,p_live_mode);
  end if;
  if o->>'state'='issued' and jsonb_array_length(o->'registrations')>1 then
    participants:=public.actv_guest_order_participants(p_order_id,p_status_token);
  end if;
  return o || jsonb_build_object('guest',jsonb_build_object(
    'race',public.actv_guest_race_info((o->>'event_id')::uuid),
    'receipt',receipt,'participants',participants));
end $function$;
revoke all on function public.actv_guest_checkout_status(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.actv_guest_checkout_status(uuid,uuid,boolean) to service_role;

-- A verified delivery and its exclusive lease commit together. The caller still
-- needs the exact lease to acknowledge. Never apply the untrusted incoming body.
create or replace function public.actv_receive_stripe_event(p_account_id text,p_live_mode boolean,
  p_event_id text,p_type text,p_object_id text,p_order_id uuid default null)
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare notice jsonb;
begin
  notice:=public.actv_record_stripe_event(p_account_id,p_live_mode,p_event_id,p_type,p_object_id,p_order_id);
  if (notice->>'processed')::boolean then return notice; end if;
  return notice || jsonb_build_object('claim',
    public.actv_claim_received_stripe_event(p_live_mode,p_account_id,p_event_id));
end $function$;
revoke all on function public.actv_receive_stripe_event(text,boolean,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.actv_receive_stripe_event(text,boolean,text,text,text,uuid) to service_role;

commit;
