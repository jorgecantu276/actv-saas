begin;

-- Link-only edits retain the current sales setting while holding the same event lock.
create or replace function public.actv_configure_event(p_event_id uuid,p_online_enabled boolean,
  p_reader_id text default null,p_slug text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare e public.eventos; c actv_payments.events; v_values jsonb;
begin
  perform public.actv_organizer(auth.uid(),p_event_id);
  if p_online_enabled is null and (nullif(btrim(p_slug),'') is null or p_reader_id is not null) then
    raise exception 'Se requiere la dirección de inscripción' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_event_id::text,12600));
  select * into strict e from public.eventos where id=p_event_id for update;
  select * into strict c from actv_payments.events where event_id=p_event_id for update;
  v_values:=jsonb_build_object('name',e.nombre_carrera,'date',e.fecha,'capacity',e.cupo_maximo,
    'price',e.precio_1,'package_name',e.nombre_precio_1,'price2',e.precio_2,'package_name2',e.nombre_precio_2,
    'distance',e.distancia,'description',e.descripcion,'image',to_jsonb(e)->>'imagen_evento',
    'slug',coalesce(p_slug,c.slug),'live_mode',c.live_mode,'online_enabled',coalesce(p_online_enabled,c.online_enabled));
  if p_reader_id is not null then v_values:=v_values||jsonb_build_object('reader_id',p_reader_id); end if;
  perform public.actv_operations_save_event(p_event_id,v_values);
  return public.actv_organizer(auth.uid(),p_event_id);
end $$;

commit;
