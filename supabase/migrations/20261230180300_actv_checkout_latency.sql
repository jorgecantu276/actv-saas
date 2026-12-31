-- Preserve the request lock, event lock, amount, mode and provider checks.
-- Keep the work inside those locks bounded by one basket (at most 20 items).
begin;

-- One cached projection per connection. Look up each item's unique registration
-- instead of planning a scan of the whole race for a short basket.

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
    'registrations',case when o.state='issued' then coalesce((select jsonb_agg(jsonb_build_object(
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

-- Online participants normally have no athlete ID yet. Re-evaluate existing
-- athletes individually for staff/terminal sales, preserving the eligibility rule.

CREATE OR REPLACE FUNCTION actv_payments.issue_financial(p_order uuid)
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
  if v_order.state='issued' or v_order.state='voided'
    or exists(select from actv_payments.items i where i.order_id=p_order
      and (select true from public.inscripciones r where r.actv_order_item_id=i.id))
  then return actv_payments.order_json(p_order); end if;
  if not actv_payments.refresh_eligibility(p_order) then return actv_payments.order_json(p_order); end if;
  select * into strict v_event from public.eventos where id=v_order.event_id for update;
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

-- Use the same lease rule for a new embedded order and for a compatible
-- legacy order being bound on retry. Never extend a hold on a plain retry.

CREATE OR REPLACE FUNCTION actv_payments.shorten_initial_embedded_hold()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.state='pending' and
    ((new.stripe_elements and (tg_op='INSERT' or not old.stripe_elements))
      or (new.mercadopago_direct and (tg_op='INSERT' or not old.mercadopago_direct))) then
    new.expires_at:=least(new.expires_at,new.created_at+interval '10 minutes');
  end if;
  return new;
end $function$;

create trigger actv_initial_embedded_lease before insert on actv_payments.orders
  for each row when (new.stripe_elements or new.mercadopago_direct)
  execute function actv_payments.shorten_initial_embedded_hold();

CREATE OR REPLACE FUNCTION actv_payments.reserve_basket(p_event_id uuid, p_request_id uuid, p_channel text, p_items jsonb, p_operator uuid, p_relay boolean, p_buyer_email text, p_live_mode boolean, p_provider text, p_embedded boolean,
  out order_key uuid, out inserted boolean)
 RETURNS record
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_event public.eventos;
  v_config actv_payments.events;
  v_account actv_payments.accounts;
  v_collector text;
  v_existing actv_payments.orders;
  v_order uuid;
  v_item jsonb;
  v_count integer;
  v_number integer:=0;
  v_price numeric;
  v_name text;
  v_amount bigint;
  v_total bigint:=0;
  v_athlete uuid;
  v_items jsonb:='[]';
begin
  if p_embedded and (p_channel is distinct from 'online' or p_live_mode is null) then
    raise exception 'Modo de pago requerido' using errcode='22023';
  end if;
  if p_request_id is null or p_event_id is null or p_channel is null
    or p_channel not in ('online','cash','terminal') or jsonb_typeof(p_items) is distinct from 'array'
    or p_relay is null then raise exception 'Pedido inválido'; end if;
  v_count:=jsonb_array_length(p_items);
  if v_count not between 1 and 20 or (p_relay and v_count<2) then raise exception 'Cantidad inválida'; end if;
  if p_channel='online' then
    -- Online modality is selected from the event contract, not the caller's relay flag.
    if p_relay then raise exception 'Modalidad de inscripción cambió' using errcode='23514'; end if;
    if p_operator is not null or p_buyer_email is null or length(p_buyer_email)>250
      or p_buyer_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
      raise exception 'Correo inválido';
    end if;
  elsif not actv_payments.can_sell(p_operator,p_event_id) then
    raise exception 'No autorizado' using errcode='42501';
  end if;
  -- A retry with the same request cannot reserve a different basket or disclose another order.
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,1));
  select * into v_existing from actv_payments.orders where request_id=p_request_id;
  if found then
    if v_existing.payment_provider is distinct from p_provider then
      raise exception 'La solicitud ya tiene otro proveedor de pago' using errcode='23514';
    end if;
    if v_existing.event_id<>p_event_id or v_existing.channel<>p_channel
       or v_existing.operator is distinct from p_operator or v_existing.original_items<>p_items
       or (p_channel<>'online' and v_existing.relay<>p_relay) or v_existing.buyer_email is distinct from lower(p_buyer_email)
       or (p_live_mode is not null and v_existing.live_mode<>p_live_mode) then
      raise exception 'La solicitud ya pertenece a otro pedido';
    end if;
    order_key:=v_existing.id;
    inserted:=false;
    return;
  end if;
  select * into v_event from public.eventos where id=p_event_id for update;
  if not found or v_event.activo is distinct from true or v_event.cupo_maximo is null or v_event.cupo_maximo<1
    or v_event.fecha < (now() at time zone 'America/Matamoros')::date then
    raise exception 'Evento no disponible';
  end if;
  if p_channel='cash' then
    insert into actv_payments.events(event_id,organizer_id)
    values(p_event_id,'00000000-0000-4000-8000-000000000ac7') on conflict do nothing;
  end if;
  select * into v_config from actv_payments.events where event_id=p_event_id;
  if not found then raise exception 'Evento no configurado'; end if;
  if p_channel='online' then
    if v_config.online_relay_size is not null then
      if v_count<>v_config.online_relay_size or exists (
        select 1 from jsonb_array_elements(p_items) j(item)
        where j.item->'relay_size' is distinct from to_jsonb(v_config.online_relay_size)
      ) then raise exception 'Modalidad de inscripción cambió' using errcode='23514'; end if;
      p_relay:=true;
    elsif exists (select 1 from jsonb_array_elements(p_items) j(item) where j.item ? 'relay_size') then
      raise exception 'Modalidad de inscripción cambió' using errcode='23514';
    end if;
  end if;
  if p_live_mode is not null and v_config.live_mode<>p_live_mode then
    raise exception 'Modo de pago no disponible';
  end if;
  if p_provider='mercadopago' then
    select collector_id into v_collector from actv_payments.mercadopago_accounts
      where organizer_id=v_config.organizer_id and live_mode=v_config.live_mode and ready;
    if not found or not v_config.mercadopago_enabled then raise exception 'Canal no disponible'; end if;
  elsif p_channel<>'cash' then
    select * into v_account from actv_payments.accounts
    where organizer_id=v_config.organizer_id and live_mode=v_config.live_mode and ready;
    if not found or (p_channel='online' and not v_config.online_enabled)
      or (p_channel='terminal' and v_config.reader_id is null) then raise exception 'Canal no disponible'; end if;
  end if;
  if actv_payments.used(p_event_id)+v_count>v_event.cupo_maximo then raise exception 'Cupo agotado'; end if;

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_number:=v_number+1;
    case v_item->>'package'
      when '1' then v_price:=v_event.precio_1; v_name:=v_event.nombre_precio_1;
      when '2' then v_price:=v_event.precio_2; v_name:=v_event.nombre_precio_2;
      else raise exception 'Paquete inválido';
    end case;
    if v_price is null or v_price<=0 or (p_channel<>'cash' and v_price<10)
      or v_price>999999.99 or v_price*100<>trunc(v_price*100)
      or nullif(trim(v_name),'') is null then raise exception 'Precio no disponible'; end if;
    v_amount:=(v_price*100)::bigint;
    if p_channel='online' then
      if length(trim(coalesce(v_item->>'nombre',''))) not between 1 and 100
        or length(trim(coalesce(v_item->>'apellido',''))) not between 1 and 100
        or length(trim(coalesce(v_item->>'telefono',''))) not between 7 and 30
        or length(trim(coalesce(v_item->>'telefono_emergencia',''))) not between 7 and 30
        or length(trim(coalesce(v_item->>'talla_playera',''))) not between 1 and 30 then
        raise exception 'Datos del participante inválidos';
      end if;
      v_athlete:=null;
    else
      v_athlete:=(v_item->>'athlete_id')::uuid;
      if v_athlete is null or not exists(select 1 from public.atletas where id=v_athlete) then
        raise exception 'Atleta no disponible';
      end if;
      if exists (select 1 from public.inscripciones
        where evento_id=p_event_id and atleta_id=v_athlete and actv_eligible is distinct from false)
        or exists (select 1 from actv_payments.items i join actv_payments.orders o on o.id=i.order_id
          where i.athlete_id=v_athlete and o.event_id=p_event_id and o.state='pending' and o.expires_at>now())
        or exists(select 1 from jsonb_array_elements(v_items) x where x->>'athlete_id'=v_athlete::text) then
        raise exception 'Atleta ya inscrito en esta carrera';
      end if;
    end if;
    v_total:=v_total+v_amount;
    v_items:=v_items || jsonb_build_array(jsonb_build_object(
      'number',v_number,'athlete_id',v_athlete,'name',v_name,'amount',v_amount,
      'participant',case when p_channel='online' then jsonb_build_object(
        'nombre',trim(v_item->>'nombre'),'apellido',trim(v_item->>'apellido'),
        'telefono',trim(v_item->>'telefono'),'telefono_emergencia',trim(v_item->>'telefono_emergencia'),
        'talla_playera',trim(v_item->>'talla_playera')) end));
  end loop;
  insert into actv_payments.orders(event_id,organizer_id,request_id,channel,operator,buyer_email,relay,
    item_count,original_items,amount,account_id,live_mode,payment_provider,mercadopago_collector_id,reader_id,expires_at,
    stripe_elements,mercadopago_direct)
  values(p_event_id,v_config.organizer_id,p_request_id,p_channel,p_operator,lower(p_buyer_email),p_relay,
    v_count,p_items,v_total,v_account.account_id,v_config.live_mode,p_provider,v_collector,
    case when p_channel='terminal' then v_config.reader_id end,
    now()+case when p_channel='online' then interval '45 minutes' else interval '15 minutes' end,
    p_embedded and p_provider='stripe',p_embedded and p_provider='mercadopago')
  returning id into v_order;
  insert into actv_payments.items(order_id,number,athlete_id,participant,name,amount)
    select v_order,i.number,i.athlete_id,i.participant,i.name,i.amount
    from jsonb_to_recordset(v_items) i(number integer,athlete_id uuid,participant jsonb,name text,amount bigint);
  order_key:=v_order;
  inserted:=true;
end $function$;

revoke all on function actv_payments.reserve_basket(uuid,uuid,text,jsonb,uuid,boolean,text,boolean,text,boolean) from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION actv_payments.create_order(p_event_id uuid, p_request_id uuid, p_channel text, p_items jsonb, p_operator uuid, p_relay boolean, p_buyer_email text, p_live_mode boolean, p_provider text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid;
begin
  select order_key into strict v_id from actv_payments.reserve_basket(p_event_id,p_request_id,p_channel,p_items,
    p_operator,p_relay,p_buyer_email,p_live_mode,p_provider,false);
  return actv_payments.order_json(v_id);
end $function$;

CREATE OR REPLACE FUNCTION public.actv_reserve_stripe_elements(p_event_id uuid, p_request_id uuid, p_items jsonb, p_buyer_email text, p_live_mode boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid; v_order actv_payments.orders;
begin
  if p_live_mode is null then raise exception 'Modo de pago requerido' using errcode='22023'; end if;
  select order_key into strict v_id from actv_payments.reserve_basket(p_event_id,p_request_id,'online',
    p_items,null,false,p_buyer_email,p_live_mode,'stripe',true);
  select * into strict v_order from actv_payments.orders where id=v_id for update;
  if v_order.stripe_elements then return actv_payments.order_json(v_id); end if;
  if v_order.state<>'pending' or v_order.provider_session_id is not null or v_order.provider_payment_id is not null
    or exists(select 1 from actv_payments.provider_attempts where order_id=v_id) then
    raise exception 'El pedido ya tiene otro flujo de pago' using errcode='23514'; end if;
  update actv_payments.orders set stripe_elements=true where id=v_id;
  return actv_payments.order_json(v_id);
end $function$;

-- Start with observed submissions, never with every order in the race.
-- Keep the seller, environment, time window, tie breaker and three failures.

CREATE OR REPLACE FUNCTION public.actv_reserve_mp_direct(p_event_id uuid, p_request_id uuid, p_items jsonb, p_buyer_email text, p_collector_id text, p_live_mode boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_order actv_payments.orders; v_id uuid; v_new boolean;
begin
  select order_key,inserted into strict v_id,v_new from actv_payments.reserve_basket(p_event_id,p_request_id,
    'online',p_items,null,false,p_buyer_email,p_live_mode,'mercadopago',true);
  select * into strict v_order from actv_payments.orders where id=v_id for update;
  if v_order.mercadopago_collector_id is distinct from p_collector_id or v_order.mercadopago_preference_id is not null
    or v_order.mercadopago_claim_id is not null then
    raise exception 'Vendedor o flujo incompatible' using errcode='23514'; end if;
  if (v_new or not v_order.mercadopago_direct) and not v_order.live_mode and (
    select count(*)=3 and bool_and(coalesce(recent.pricing,false)) from (
      select a.submission_http_status=400 and a.submission_provider_error='bad_request'
        and a.submission_cause_codes=array['10107']::text[] and a.payment_id is null as pricing
      from actv_payments.mercadopago_attempts a
      where a.submission_observed_at>now()-interval '10 minutes'
        and (select o.event_id=v_order.event_id
          and o.mercadopago_collector_id=v_order.mercadopago_collector_id and not o.live_mode
          from actv_payments.orders o where o.id=a.order_id)
      order by a.submission_observed_at desc,a.id desc limit 3
    ) recent
  ) then raise exception 'mp_sandbox_10107_cooldown' using errcode='PT429'; end if;
  if not v_order.mercadopago_direct then
    update actv_payments.orders set mercadopago_direct=true where id=v_id;
  end if;
  return actv_payments.mp_direct_order(v_id);
end $function$;

CREATE OR REPLACE FUNCTION public.actv_attach_provider(p_order_id uuid, p_account_id text, p_live_mode boolean, p_session_id text DEFAULT NULL::text, p_payment_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_order actv_payments.orders;
begin
  select * into strict v_order from actv_payments.orders where id=p_order_id for update;
  if v_order.payment_provider<>'stripe' or v_order.account_id is distinct from p_account_id
    or v_order.live_mode is distinct from p_live_mode
    or (p_session_id is not null and (v_order.channel<>'online' or p_session_id !~ '^cs_[A-Za-z0-9_]+$'))
    or (p_payment_id is not null and p_payment_id !~ '^pi_[A-Za-z0-9_]+$')
    or (p_session_id is not null and v_order.provider_session_id is not null and p_session_id<>v_order.provider_session_id)
    or (p_payment_id is not null and v_order.provider_payment_id is not null and p_payment_id<>v_order.provider_payment_id) then
    raise exception 'Referencia de Stripe incompatible';
  end if;
  if v_order.channel='terminal' and v_order.state<>'pending'
    and v_order.provider_payment_id is distinct from p_payment_id then
    raise exception 'El pedido de terminal está cerrado';
  end if;
  -- The reference validation above also applies to a replay. Avoid rewriting
  -- an already bound reference when the signed confirmation arrives.
  if (v_order.provider_session_id is null and p_session_id is not null)
     or (v_order.provider_payment_id is null and p_payment_id is not null) then
    update actv_payments.orders set provider_session_id=coalesce(provider_session_id,p_session_id),
      provider_payment_id=coalesce(provider_payment_id,p_payment_id) where id=p_order_id;
  end if;
  return actv_payments.order_json(p_order_id);
end $function$;

-- Count issued and legacy registrations once. All rows count, including
-- void or refunded entries, exactly as in used() before this migration.
-- Trigger installation excludes writers through the backfill. Each change
-- rolls back together with the registration. Pending orders stay time-based.
create table actv_payments.registration_totals (
  event_id uuid primary key,
  registered bigint not null check (registered >= 0)
);
alter table actv_payments.registration_totals enable row level security;
revoke all on actv_payments.registration_totals from public,anon,authenticated,service_role;

create function actv_payments.track_registrations() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='TRUNCATE' then
    delete from actv_payments.registration_totals;
    return null;
  end if;
  if tg_op='UPDATE' and new.evento_id is not distinct from old.evento_id then return null; end if;
  if tg_op<>'INSERT' and old.evento_id is not null then
    update actv_payments.registration_totals set registered=registered-1 where event_id=old.evento_id;
    if not found then raise exception 'Revisar cupo de la carrera' using errcode='23514'; end if;
  end if;
  if tg_op<>'DELETE' and new.evento_id is not null then
    insert into actv_payments.registration_totals as t(event_id,registered) values(new.evento_id,1)
      on conflict (event_id) do update set registered=t.registered+1;
  end if;
  return null;
end $$;
revoke all on function actv_payments.track_registrations() from public,anon,authenticated,service_role;
create trigger actv_registration_totals after insert or delete or update of evento_id on public.inscripciones
  for each row execute function actv_payments.track_registrations();
create trigger actv_registration_totals_reset after truncate on public.inscripciones
  for each statement execute function actv_payments.track_registrations();

insert into actv_payments.registration_totals(event_id,registered)
  select evento_id,count(*) from public.inscripciones where evento_id is not null group by evento_id;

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
    + (select coalesce(sum(item_count),0) from actv_payments.orders
       where event_id=p_event and state='pending' and expires_at>now() and id is distinct from p_exclude)
  );
end $function$;

notify pgrst,'reload schema';
commit;
