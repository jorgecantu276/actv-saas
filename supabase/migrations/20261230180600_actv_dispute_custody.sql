-- A financial hold can coexist with valid entries. A full loss is final per
-- registration, with offline stock quarantined until the owning station returns.
begin;

create table actv_payments.kit_roster_custody (
  registration_id uuid not null references public.inscripciones(id),
  event_id uuid not null references public.eventos(id),
  station_id uuid not null,
  roster_id uuid not null,
  assigned_by uuid not null,
  assigned_at timestamptz not null default clock_timestamp(),
  returned_at timestamptz,
  returned_by uuid,
  delivered boolean,
  primary key(registration_id,roster_id),
  check ((returned_at is null) = (delivered is null) and (returned_at is null) = (returned_by is null))
);
create unique index actv_exclusive_kit_station on actv_payments.kit_roster_custody(registration_id)
  where returned_at is null;

create table actv_payments.chargeback_entries (
  registration_id uuid primary key references public.inscripciones(id),
  event_id uuid not null references public.eventos(id),
  order_id uuid not null references actv_payments.orders(id),
  reference text not null,
  roster_id uuid,
  outcome text not null check(outcome in ('delivered','awaiting_station','released')),
  recorded_at timestamptz not null default clock_timestamp(),
  resolved_at timestamptz,
  foreign key(registration_id,roster_id) references actv_payments.kit_roster_custody(registration_id,roster_id),
  check ((outcome='awaiting_station') = (resolved_at is null)),
  check (outcome<>'awaiting_station' or roster_id is not null)
);
create index actv_released_by_race on actv_payments.chargeback_entries(event_id) where outcome='released';
alter table actv_payments.kit_roster_custody enable row level security;
alter table actv_payments.chargeback_entries enable row level security;
revoke all on actv_payments.kit_roster_custody,actv_payments.chargeback_entries from public,anon,authenticated,service_role;

-- Take the registration lock before consulting custody. A concurrent handover
-- will either finish first or see the cancellation before it can deliver.
create function actv_payments.resolve_full_chargeback(p_order uuid,p_reference text) returns void
language plpgsql set search_path='' as $$
declare reg record; batch uuid;
begin
  for reg in
    select r.id,r.evento_id,r.kit_entregado
    from actv_payments.items i join public.inscripciones r on r.actv_order_item_id=i.id
    where i.order_id=p_order order by r.id for update of r
  loop
    select roster_id into batch from actv_payments.kit_roster_custody
      where registration_id=reg.id and returned_at is null;
    insert into actv_payments.chargeback_entries
      (registration_id,event_id,order_id,reference,roster_id,outcome,resolved_at)
    values(reg.id,reg.evento_id,p_order,p_reference,batch,
      case when reg.kit_entregado then 'delivered' when batch is not null then 'awaiting_station' else 'released' end,
      case when reg.kit_entregado or batch is null then clock_timestamp() end)
    on conflict(registration_id) do nothing;
  end loop;
end $$;

-- Internal database boundary for an authenticated sync worker. Never expose
-- device-supplied IDs as proof of authorization through the public API.
create function actv_payments.assign_kit_roster(p_event uuid,p_registration uuid,p_station uuid,p_roster uuid,p_actor uuid)
returns void language plpgsql set search_path='' as $$
declare reg public.inscripciones; prior actv_payments.kit_roster_custody;
begin
  if actv_payments.can_issue_kit(p_actor,p_event) is not true then raise insufficient_privilege; end if;
  select * into strict reg from public.inscripciones where id=p_registration and evento_id=p_event for update;
  select * into prior from actv_payments.kit_roster_custody
    where registration_id=p_registration and roster_id=p_roster;
  if found then
    if prior.station_id is distinct from p_station or prior.returned_at is not null or reg.actv_eligible is not true then
      raise check_violation using message='Padrón cerrado o asignado a otra estación';
    end if;
    return;
  end if;
  if reg.kit_entregado or reg.actv_order_item_id is null or reg.actv_eligible is not true
    or actv_payments.kit_pickup_allowed(p_registration) is not true then
    raise check_violation using message='Folio no disponible para el padrón';
  end if;
  insert into actv_payments.kit_roster_custody(registration_id,event_id,station_id,roster_id,assigned_by)
  values(p_registration,p_event,p_station,p_roster,p_actor);
end $$;

create function actv_payments.guard_kit_station() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select from actv_payments.kit_roster_custody where registration_id=new.id and returned_at is null)
    or exists(select from actv_payments.chargeback_entries where registration_id=new.id and outcome='released') then
    raise check_violation using message='El folio está asignado a una estación o fue cancelado';
  end if;
  return new;
end $$;
create trigger actv_kit_station_guard before update of kit_entregado on public.inscripciones
  for each row when (new.kit_entregado is true and old.kit_entregado is not true)
  execute function actv_payments.guard_kit_station();

-- A return means the tablet durably surrendered its right to deliver. A
-- heartbeat or a normal incremental sync cannot be used as this acknowledgment.
create function actv_payments.return_kit_roster(p_event uuid,p_registration uuid,p_station uuid,p_roster uuid,p_actor uuid,p_delivered boolean)
returns void language plpgsql set search_path='' as $$
declare batch actv_payments.kit_roster_custody; purchase uuid;
begin
  if actv_payments.can_issue_kit(p_actor,p_event) is not true then raise insufficient_privilege; end if;
  select i.order_id into strict purchase from public.inscripciones r join actv_payments.items i on i.id=r.actv_order_item_id
    where r.id=p_registration and r.evento_id=p_event;
  perform from actv_payments.orders where id=purchase for update;
  perform from public.eventos where id=p_event for share;
  perform from public.inscripciones where id=p_registration for update;
  select * into strict batch from actv_payments.kit_roster_custody
    where registration_id=p_registration and event_id=p_event and station_id=p_station and roster_id=p_roster for update;
  if batch.returned_at is not null then
    if batch.delivered is distinct from p_delivered then raise check_violation using message='Acuse contradictorio'; end if;
    return;
  end if;
  update actv_payments.kit_roster_custody set returned_at=clock_timestamp(),returned_by=p_actor,delivered=p_delivered
    where registration_id=p_registration and roster_id=p_roster;
  update actv_payments.chargeback_entries set outcome=case when p_delivered then 'delivered' else 'released' end,
    resolved_at=clock_timestamp() where registration_id=p_registration and roster_id=p_roster and outcome='awaiting_station';
  if found then perform actv_payments.refresh_eligibility(purchase); end if;
  if p_delivered then
    update public.inscripciones set kit_entregado=true where id=p_registration;
  end if;
end $$;
revoke all on function actv_payments.resolve_full_chargeback(uuid,text),
  actv_payments.assign_kit_roster(uuid,uuid,uuid,uuid,uuid),
  actv_payments.return_kit_roster(uuid,uuid,uuid,uuid,uuid,boolean),
  actv_payments.guard_kit_station() from public,anon,authenticated,service_role;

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
 -- Only a single definitive loss for this entire capture can identify every entry.
 min(a.reference) filter(where a.kind='dispute' and a.state='lost'
   and a.amount=c.amount and a.currency=c.currency) full_loss,
 count(*) filter(where a.kind='dispute' and a.state='lost') losses,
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
 'pending',r.pending,
 'full_loss',case when a.losses=1 and a.refunded=0 and not a.pending and r.pending=0 and r.refunded=0 then a.full_loss end,
 'entry_hold',c.order_id is null or r.pending>0 or r.whole or a.pending or a.unmapped or coalesce(c.mercadopago_refunded,0)>0,
 'hold',c.order_id is null or r.pending>0 or r.whole or a.pending or a.disputed or a.unmapped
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
   'entry_hold',c.order_id is null or r.whole or o.mercadopago_refunded<>r.mapped,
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

CREATE OR REPLACE FUNCTION actv_payments.financial_item_state_previous(p_order uuid)
 RETURNS TABLE(item_id uuid, eligible boolean, refunded_minor bigint, mapped boolean)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
 return query
 select i.id,not coalesce((s.j->>'entry_hold')::boolean,true)
 -- A historical full loss with no recorded outcome must not reactivate
 -- while awaiting reconciliation. Later adjustments cannot revive a release.
 and coalesce((
   select d.outcome='delivered' from public.inscripciones reg
   join actv_payments.chargeback_entries d on d.registration_id=reg.id
   where reg.actv_order_item_id=i.id), s.j->>'full_loss' is null)
 and not exists(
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
 select i.id, not (s.j->>'entry_hold')::boolean and not r.blocked,
   case when r.refunded then i.amount else 0 end,r.mapped
 from actv_payments.items i join actv_payments.orders o on o.id=i.order_id and o.mercadopago_direct
 cross join lateral(select actv_payments.financial_order_state(o.id) j) s
 cross join lateral (
   select count(*)>0 mapped,coalesce(bool_or(status not in ('failed','canceled')),false) blocked,
     coalesce(bool_or(status='succeeded' and provider_refund_id is not null),false) refunded
   from actv_payments.participant_refund_requests where order_id=o.id and i.id=any(item_ids)
 ) r where i.order_id=p_order;
end $function$;

CREATE OR REPLACE FUNCTION actv_payments.refresh_financial_eligibility(p_order uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare j jsonb; ok boolean; registered boolean;
begin
 if not exists(select 1 from actv_payments.captures where order_id=p_order) then return false; end if;
 j:=actv_payments.financial_order_state(p_order);
 -- The caller holds the order lock. Initial issuance cannot update any existing
 -- folios. Avoid constructing every item balance under the event lock in that case.
 select exists(select from actv_payments.items i where i.order_id=p_order
   and (select true from public.inscripciones r where r.actv_order_item_id=i.id)) into registered;
 if registered then
   if j->>'full_loss' is not null then
     perform actv_payments.resolve_full_chargeback(p_order,j->>'full_loss');
   end if;
   update public.inscripciones r set actv_eligible=f.eligible from actv_payments.financial_item_state(p_order) f
   where r.actv_order_item_id=f.item_id and r.actv_eligible is distinct from f.eligible;
 end if;
 ok:=not (j->>'hold')::boolean and (j->>'refunded')::bigint=0 and (j->>'captured')::bigint>0;
 if not ok then update actv_payments.orders set state=case when (j->>'refunded')::bigint>=(j->>'captured')::bigint
 and (j->>'captured')::bigint>0 then 'voided' else 'review' end where id=p_order;
 elsif registered
 then update actv_payments.orders set state='issued' where id=p_order; end if;
 return ok;
end $function$;

CREATE OR REPLACE FUNCTION actv_payments.used(p_event uuid, p_exclude uuid DEFAULT NULL::uuid)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return (
  select
    coalesce((select registered from actv_payments.registration_totals where event_id=p_event),
      (select count(*) from public.inscripciones where evento_id=p_event))
    -- Original folios remain immutable and unique. Give back only confirmed
    -- cancellations. A refund, an open case or a missing tablet frees nothing.
    - (select count(*) from actv_payments.chargeback_entries where event_id=p_event and outcome='released')
    + (select coalesce(sum(item_count),0) from actv_payments.orders
       where event_id=p_event and state='pending' and expires_at>now() and id is distinct from p_exclude)
  );
end $function$;

CREATE OR REPLACE FUNCTION actv_payments.order_json(p_order uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return (
  select jsonb_build_object(
    'order_id',o.id,'created_at',o.created_at,'status_token',o.status_token,'channel',o.channel,'state',o.state,
    'amount',o.amount,'currency',o.currency,'account_id',o.account_id,'live_mode',o.live_mode,
    'reader_id',o.reader_id,'expires_at',o.expires_at,'provider_session_id',o.provider_session_id,
    'provider_payment_id',o.provider_payment_id,'event_id',o.event_id,'buyer_email',o.buyer_email,
    'provider',o.payment_provider,'mercadopago_collector_id',o.mercadopago_collector_id,
    'provider_preference_id',o.mercadopago_preference_id,'mercadopago_payment_id',o.mercadopago_payment_id,
    'mercadopago_claim_id',o.mercadopago_claim_id,'stripe_elements',o.stripe_elements,
    'mercadopago_direct',o.mercadopago_direct,
    'application_fee_amount',o.application_fee_amount,
    'items',(select jsonb_agg(jsonb_build_object('name',i.name,'amount',i.amount) order by i.number)
             from actv_payments.items i where i.order_id=o.id),
    'registrations',case when o.state='issued' or
        (o.state='review' and o.channel='online' and (o.mercadopago_disputed or exists(
          select from actv_payments.adjustments adj where adj.account_id=o.account_id
            and adj.live_mode=o.live_mode and adj.payment_id=o.provider_payment_id and adj.kind='dispute'
            and adj.state not in ('won','warning_closed','warning_needs_response','warning_under_review'))))
        then coalesce((select jsonb_agg(jsonb_build_object(
        'id',r.id,'created_at',r.created_at,'folio_asignado',r.folio_asignado,
        'monto_pagado',r.monto_pagado,'paquete_comprado',r.paquete_comprado) order by i.number)
      from actv_payments.items i cross join lateral (
        select id,created_at,folio_asignado,monto_pagado,paquete_comprado
        from public.inscripciones where actv_order_item_id=i.id and actv_eligible limit 1
      ) r where i.order_id=o.id),'[]'::jsonb) else '[]'::jsonb end
  )
  from actv_payments.orders o where o.id=p_order
  );
end $function$;

create or replace function public.actv_guest_order_participants(p_order_id uuid, p_status_token uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'folio', registration.folio_asignado,
    'name', nullif(concat_ws(' ', snapshot.original#>>'{participant,nombre}', snapshot.original#>>'{participant,apellido}'), ''),
    'package_name', item.name
  ) order by item.number), '[]'::jsonb)
  from actv_payments.orders orders
  join actv_payments.items item on item.order_id=orders.id
  join public.inscripciones registration on registration.actv_order_item_id=item.id
  left join actv_payments.registration_snapshots snapshot on snapshot.registration_id=registration.id
  where orders.id=p_order_id and orders.status_token=p_status_token
    and orders.channel='online' and registration.actv_eligible
    and (orders.state='issued' or (orders.state='review' and
      (orders.mercadopago_disputed or exists(
        select from actv_payments.adjustments a where a.account_id=orders.account_id
          and a.live_mode=orders.live_mode and a.payment_id=orders.provider_payment_id
          and a.kind='dispute' and a.state not in ('won','warning_closed','warning_needs_response','warning_under_review')))))
$$;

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
  if jsonb_array_length(o->'registrations')>1 then
    participants:=public.actv_guest_order_participants(p_order_id,p_status_token);
  end if;
  return o || jsonb_build_object('guest',jsonb_build_object(
    'race',public.actv_guest_race_info((o->>'event_id')::uuid),
    'receipt',receipt,'participants',participants));
end $function$;

commit;
