begin;

create table actv_payments.race_logistics (
  event_id uuid primary key references public.eventos(id),
  venue text check (length(venue) between 1 and 180),
  start_time time,
  pickup_details text check (length(pickup_details) between 1 and 500)
);

revoke all on table actv_payments.race_logistics from public, anon, authenticated, service_role;

create function actv_payments.race_information(p_event_id uuid) returns jsonb
language sql stable set search_path='' as $$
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
$$;

revoke all on function actv_payments.race_information(uuid) from public, anon, authenticated, service_role;

create function public.actv_public_race_schedule(p_live_mode boolean default false) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(
    entry.value || jsonb_build_object(
      'venue', logistics.venue,
      'start_time', left(logistics.start_time::text, 5),
      'image_url', nullif(btrim(event.imagen_evento), ''),
      'phase', coalesce(lifecycle.phase, 'scheduled'),
      'sales_paused', coalesce(lifecycle.sales_paused, false),
      'public_message', coalesce(lifecycle.public_message, '')
    ) order by entry.position), '[]'::jsonb)
  from jsonb_array_elements(actv_payments.public_races_before_lifecycle(p_live_mode))
    with ordinality as entry(value, position)
  join public.eventos event on event.id=(entry.value->>'event_id')::uuid
  left join actv_payments.race_logistics logistics on logistics.event_id=(entry.value->>'event_id')::uuid
  left join actv_payments.event_lifecycle lifecycle on lifecycle.event_id=(entry.value->>'event_id')::uuid
$$;

create function public.actv_public_race_info(p_slug text, p_live_mode boolean default false) returns jsonb
language sql stable security definer set search_path='' as $$
  select actv_payments.race_information(event.event_id)
  from actv_payments.catalog_before_lifecycle(null, p_slug) catalog(value)
  join actv_payments.events event on event.event_id=(catalog.value->>'event_id')::uuid
  where length(p_slug) between 1 and 160 and event.live_mode=p_live_mode
$$;

create function public.actv_guest_race_info(p_event_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select actv_payments.race_information(p_event_id)
$$;

create function public.actv_guest_order_participants(p_order_id uuid, p_status_token uuid) returns jsonb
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
    and orders.channel='online' and orders.state='issued'
$$;

create or replace function public.actv_catalog(p_event_id uuid default null, p_slug text default null) returns jsonb
language sql stable security definer set search_path='' as $$
  select catalog.value || jsonb_build_object('live_mode', event.live_mode)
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
      'public_details', actv_payments.race_information(p_event_id)
    )
    from public.eventos e where e.id=p_event_id
  );
end $$;

create function public.actv_save_race_logistics(
  p_event_id uuid, p_venue text, p_start_time text, p_pickup_details text
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  venue text := nullif(btrim(p_venue), '');
  local_start text := nullif(btrim(p_start_time), '');
  pickup text := nullif(btrim(p_pickup_details), '');
begin
  perform public.actv_organizer(auth.uid(), p_event_id);
  if length(venue)>180 or length(pickup)>500 or local_start !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'Revisa el lugar, la hora y la entrega de kits' using errcode='22023';
  end if;

  insert into actv_payments.race_logistics(event_id, venue, start_time, pickup_details)
  values(p_event_id, venue, local_start::time, pickup)
  on conflict(event_id) do update set
    venue=excluded.venue, start_time=excluded.start_time, pickup_details=excluded.pickup_details;
  return actv_payments.race_information(p_event_id);
end $$;

revoke all on function public.actv_public_race_schedule(boolean), public.actv_public_race_info(text, boolean),
  public.actv_guest_race_info(uuid), public.actv_guest_order_participants(uuid, uuid),
  public.actv_save_race_logistics(uuid, text, text, text)
from public, anon, authenticated, service_role;

grant execute on function public.actv_public_race_schedule(boolean), public.actv_public_race_info(text, boolean)
to anon, authenticated, service_role;
grant execute on function public.actv_guest_race_info(uuid), public.actv_guest_order_participants(uuid, uuid) to service_role;
grant execute on function public.actv_save_race_logistics(uuid, text, text, text) to authenticated;

commit;
