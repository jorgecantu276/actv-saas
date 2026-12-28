begin;

create or replace function public.actv_runner_dashboard() returns jsonb
language sql stable security definer set search_path='' as $$
  with entries as materialized (
    select r.*, actv_payments.registration_entry_allowed(r.registration_id) as entry_allowed,
      actv_payments.lifecycle(r.event_id) as lifecycle
    from actv_payments.runner_registrations(auth.uid()) r
  )
  select jsonb_build_object(
    'registrations', coalesce(jsonb_agg(
      (to_jsonb(r) - 'registration_id' - 'lifecycle') || jsonb_build_object(
        'event_status', r.lifecycle->>'phase', 'event_notice', r.lifecycle->>'public_message'
      ) || case when r.personal and not r.attended and r.entry_allowed
          and r.event_date >= (now() at time zone 'America/Matamoros')::date
          and r.lifecycle->>'phase' = 'scheduled'
        then jsonb_build_object('pass', jsonb_strip_nulls(jsonb_build_object(
          'qr', 'ACTV1|' || r.event_id || '|' || r.registration_id,
          'package', registration.paquete_comprado, 'shirt_size', snapshot.effective#>>'{participant,talla_playera}',
          'kit_delivered', registration.kit_entregado, 'venue', logistics.venue,
          'start_time', left(logistics.start_time::text, 5), 'pickup_details', logistics.pickup_details
        )))
        else '{}'::jsonb end
      order by r.event_date desc, r.event_id, r.folio), '[]'::jsonb),
    'attended_count', count(distinct r.event_id) filter (where r.attended and r.personal)
  )
  from entries r
  join public.inscripciones registration on registration.id=r.registration_id
  left join actv_payments.registration_snapshots snapshot on snapshot.registration_id=r.registration_id
  left join actv_payments.race_logistics logistics on logistics.event_id=r.event_id
$$;

notify pgrst,'reload schema';
commit;
