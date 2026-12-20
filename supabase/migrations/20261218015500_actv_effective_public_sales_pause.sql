begin;

-- The global sales gate blocks new orders already. Reflect its effective
-- state in the public race catalogue without exposing the operational reason
-- or changing guest order recovery, eligibility, receipt or settlement.
create function actv_payments.new_sales_paused() returns boolean
language sql stable set search_path='' as $$
  select coalesce((select paused from actv_payments.sales_control where singleton), true)
$$;
revoke all on function actv_payments.new_sales_paused() from public,anon,authenticated;

create or replace function public.actv_public_race_schedule(p_live_mode boolean default false) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(
    entry.value || jsonb_build_object(
      'venue', logistics.venue,
      'start_time', left(logistics.start_time::text, 5),
      'image_url', nullif(btrim(event.imagen_evento), ''),
      'phase', coalesce(lifecycle.phase, 'scheduled'),
      'sales_paused', coalesce(lifecycle.sales_paused, false) or actv_payments.new_sales_paused(),
      'public_message', coalesce(lifecycle.public_message, '')
    ) order by entry.position), '[]'::jsonb)
  from jsonb_array_elements(actv_payments.public_races_before_lifecycle(p_live_mode))
    with ordinality as entry(value, position)
  join public.eventos event on event.id=(entry.value->>'event_id')::uuid
  left join actv_payments.race_logistics logistics on logistics.event_id=(entry.value->>'event_id')::uuid
  left join actv_payments.event_lifecycle lifecycle on lifecycle.event_id=(entry.value->>'event_id')::uuid
$$;

create or replace function public.actv_public_race_info(p_slug text, p_live_mode boolean default false) returns jsonb
language sql stable security definer set search_path='' as $$
  select case when actv_payments.new_sales_paused()
    then actv_payments.race_information(event.event_id) || jsonb_build_object('sales_paused', true)
    else actv_payments.race_information(event.event_id) end
  from actv_payments.catalog_before_lifecycle(null, p_slug) catalog(value)
  join actv_payments.events event on event.event_id=(catalog.value->>'event_id')::uuid
  where length(p_slug) between 1 and 160 and event.live_mode=p_live_mode
$$;

create or replace function public.actv_public_community_calendar(p_live_mode boolean default false) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', entry.id, 'name', entry.name, 'event_date', entry.event_date,
    'organizer', entry.organizer, 'venue', entry.venue, 'distance', entry.distance,
    'status', entry.status, 'flyer_path', entry.flyer_path, 'linked_event_id', config.event_id,
    'checkout_slug', case when not actv_payments.new_sales_paused() and entry.status='scheduled' and event.fecha=entry.event_date
      and coalesce(lifecycle.phase,'scheduled')='scheduled' and not coalesce(lifecycle.sales_paused,false)
      and (catalog.value->>'available')::integer>0 then catalog.value->>'slug' end
  ) order by entry.event_date, entry.name, entry.id), '[]'::jsonb)
  from public.actv_community_events entry
  left join actv_payments.events config on config.event_id=entry.linked_event_id and config.live_mode=p_live_mode
  left join public.eventos event on event.id=config.event_id
  left join actv_payments.event_lifecycle lifecycle on lifecycle.event_id=config.event_id
  left join lateral actv_payments.catalog_before_lifecycle(config.event_id, null) catalog(value)
    on config.event_id is not null
  where entry.published
$$;
notify pgrst,'reload schema';
commit;
