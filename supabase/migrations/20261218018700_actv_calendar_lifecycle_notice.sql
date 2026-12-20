begin;

-- Retain the independent editorial date while exposing conflicts from linked operational races.
create or replace function public.actv_public_community_calendar(p_live_mode boolean default false) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',entry.id,'name',entry.name,'event_date',entry.event_date,
    'organizer',entry.organizer,'venue',entry.venue,'distance',entry.distance,
    'status',entry.status,'flyer_path',entry.flyer_path,
    'linked_event_id',primary_option.value->>'event_id','checkout_slug',primary_option.value->>'checkout_slug',
    'registration_options',choices.options
  ) order by entry.event_date,entry.name,entry.id),'[]'::jsonb)
  from public.actv_community_events entry
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object(
      'event_id',race.id,'name',race.nombre_carrera,'distance',race.distancia,'event_date',race.fecha,
      'phase',coalesce(lifecycle.phase,'scheduled'),'public_notice',nullif(lifecycle.public_message,''),
      'checkout_slug',case when not actv_payments.new_sales_paused() and (not p_live_mode or actv_payments.privacy_ready())
        and entry.status='scheduled' and race.fecha=entry.event_date
        and coalesce(lifecycle.phase,'scheduled')='scheduled' and not coalesce(lifecycle.sales_paused,false)
        and (catalog.value->>'available')::integer>0 then catalog.value->>'slug' end
    ) order by option.position),'[]'::jsonb) as options
    from public.actv_community_event_registration_options option
    join actv_payments.events config on config.event_id=option.event_id and config.live_mode=p_live_mode
    join public.eventos race on race.id=config.event_id
    left join actv_payments.event_lifecycle lifecycle on lifecycle.event_id=race.id
    left join lateral actv_payments.catalog_before_lifecycle(config.event_id,null) catalog(value) on true
    where option.community_event_id=entry.id
  ) choices
  left join lateral (select value from jsonb_array_elements(choices.options) as primary_choice(value)
    where value->>'event_id'=entry.linked_event_id::text) primary_option on true
  where entry.published
$$;
notify pgrst,'reload schema';
commit;
