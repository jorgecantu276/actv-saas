begin;

alter table actv_payments.events add column online_relay_size integer check(online_relay_size between 2 and 20);

create or replace function actv_payments.create_order(
  p_event_id uuid,p_request_id uuid,p_channel text,p_items jsonb,p_operator uuid,
  p_relay boolean,p_buyer_email text,p_live_mode boolean,p_provider text
) returns jsonb language plpgsql security definer set search_path = '' as $$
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
    return actv_payments.order_json(v_existing.id);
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
    item_count,original_items,amount,account_id,live_mode,payment_provider,mercadopago_collector_id,reader_id,expires_at)
  values(p_event_id,v_config.organizer_id,p_request_id,p_channel,p_operator,lower(p_buyer_email),p_relay,
    v_count,p_items,v_total,v_account.account_id,v_config.live_mode,p_provider,v_collector,
    case when p_channel='terminal' then v_config.reader_id end,
    now()+case when p_channel='online' then interval '45 minutes' else interval '15 minutes' end)
  returning id into v_order;
  insert into actv_payments.items(order_id,number,athlete_id,participant,name,amount)
    select v_order,i.number,i.athlete_id,i.participant,i.name,i.amount
    from jsonb_to_recordset(v_items) i(number integer,athlete_id uuid,participant jsonb,name text,amount bigint);
  return actv_payments.order_json(v_order);
end $$;

create or replace function public.actv_catalog(p_event_id uuid default null, p_slug text default null) returns jsonb
language sql stable security definer set search_path='' as $$
  select catalog.value || jsonb_build_object('live_mode', event.live_mode, 'online_relay_size', event.online_relay_size)
  from actv_payments.catalog_before_lifecycle(p_event_id, p_slug) catalog(value)
  join actv_payments.events event on event.event_id=(catalog.value->>'event_id')::uuid
  where not exists (
    select 1 from actv_payments.event_lifecycle lifecycle
    where lifecycle.event_id=event.event_id and lifecycle.sales_paused
  )
$$;

create or replace function public.actv_organizer_event_detail(p_event_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  context jsonb;
begin
  context := public.actv_organizer(auth.uid(), p_event_id);
  return context || (
    select jsonb_build_object(
      'date', e.fecha, 'distance', e.distancia, 'capacity', e.cupo_maximo,
      'online_relay_size', configuration.online_relay_size,
      'relay_configuration_locked', (configuration.online_enabled or configuration.mercadopago_enabled or exists(select 1 from actv_payments.orders o where o.event_id=e.id and o.channel='online')),
      'public_details', actv_payments.race_information(p_event_id)
    )
    from public.eventos e join actv_payments.events configuration on configuration.event_id=e.id where e.id=p_event_id
  );
end $$;

-- An explicitly configured online relay admits one exact-sized team per order.
create function public.actv_set_online_relay(p_event_id uuid,p_team_size integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_configuration actv_payments.events; v_capacity integer;
begin
  perform public.actv_organizer(auth.uid(),p_event_id);
  if p_team_size is not null and (p_team_size<2 or p_team_size>20) then
    raise exception 'El relevo debe tener entre 2 y 20 participantes' using errcode='22023';
  end if;
  select cupo_maximo into strict v_capacity from public.eventos where id=p_event_id for update;
  select * into strict v_configuration from actv_payments.events where event_id=p_event_id for update;
  -- Recheck permission and event identity under lock. No changes to an existing online contract.
  perform public.actv_organizer(auth.uid(),p_event_id);
  if p_team_size is not null and (v_capacity is null or p_team_size>v_capacity) then
    raise exception 'El equipo excede el cupo de la carrera' using errcode='22023';
  end if;
  if v_configuration.online_relay_size is distinct from p_team_size then
    if v_configuration.online_enabled or v_configuration.mercadopago_enabled or exists (
      select 1 from actv_payments.orders where event_id=p_event_id and channel='online'
    ) then raise exception 'Cierra las inscripciones antes de definir la modalidad y conserva los pedidos existentes' using errcode='23514'; end if;
    update actv_payments.events set online_relay_size=p_team_size where event_id=p_event_id;
  end if;
  return public.actv_organizer_event_detail(p_event_id);
end $$;
revoke all on function public.actv_set_online_relay(uuid,integer) from public,anon,service_role;
grant execute on function public.actv_set_online_relay(uuid,integer) to authenticated;

notify pgrst,'reload schema';
commit;
