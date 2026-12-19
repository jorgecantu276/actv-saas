begin;

-- The public schedule predates Mercado Pago and required a ready Stripe
-- account even when the race selected a different provider. Reuse the same
-- event catalog that validates both providers, organizer preference, mode,
-- active/date eligibility, prices and remaining capacity at checkout.
-- Keep the unpaused base separate so the lifecycle/privacy wrappers can
-- continue showing event information while withholding new purchases.
create or replace function actv_payments.public_races_before_lifecycle(p_live_mode boolean default false)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(course order by event_date,event_id),'[]'::jsonb)
  from (
    select e.fecha as event_date,e.id as event_id,
      jsonb_build_object('event_id',e.id,'name',e.nombre_carrera,'date',e.fecha,
        'distance',e.distancia,'slug',catalog.value->>'slug',
        'price',price.minimum_price,'available',catalog.value->'available') as course
    from actv_payments.events c join public.eventos e on e.id=c.event_id
    cross join lateral actv_payments.catalog_before_registration_snapshots(c.event_id,null) catalog(value)
    cross join lateral (
      select min((package.value->>'amount')::bigint) as minimum_price
      from jsonb_array_elements(catalog.value->'packages') package(value)
    ) price
    where c.live_mode=p_live_mode and e.activo and (c.online_enabled or c.mercadopago_enabled)
      and e.fecha >= (now() at time zone 'America/Matamoros')::date
      and price.minimum_price is not null
    order by e.fecha,e.id limit 100
  ) visible
$$;

notify pgrst,'reload schema';
commit;
