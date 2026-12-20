begin;

-- Status is computed only for the authorized staff page, not for the event's
-- entire roster. A historical reference alone cannot establish accessibility.
-- The existing exact organizer projection and all filters/authority remain.
create index if not exists actv_registration_evidence_reference
  on public.inscripciones(md5(foto_evidencia)) where foto_evidencia is not null;

create or replace function public.actv_operations_roster(p_event_id uuid,p_query text default '',p_offset integer default 0,
  p_limit integer default 50,p_filter text default 'all',p_sort text default 'folio_asc') returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_sell boolean; v_rows jsonb; v_total bigint; v_stats jsonb;
begin
  if not actv_payments.can_operate_event(auth.uid(),p_event_id) then raise exception 'Evento no asignado' using errcode='42501'; end if;
  if p_offset is null or p_offset<0 or p_offset>1000000 or p_limit is null or p_limit not between 1 and 100
    or p_query is null or length(p_query)>120 or p_filter is null or p_filter not in ('all','pending','delivered','present','unrecorded')
    or p_sort is null or p_sort not in ('folio_asc','folio_desc','fecha_asc','fecha_desc','nombre_asc','nombre_desc')
    then raise exception 'Página inválida' using errcode='22023'; end if;
  v_sell:=actv_payments.can_sell(auth.uid(),p_event_id);
  -- Organizer membership permits a deliberately narrow participant projection.
  -- Restrict filters and sorts as well as output to avoid hidden-data inference.
  if not v_sell then
    if p_filter not in ('all','present','unrecorded') or p_sort not in ('folio_asc','folio_desc','nombre_asc','nombre_desc') then
      raise exception 'Filtro no disponible para organizadores' using errcode='22023'; end if;
    with records as (
      select r.id,r.folio_asignado,r.paquete_comprado,
        jsonb_build_object('nombre',s.effective#>>'{participant,nombre}',
          'apellido',s.effective#>>'{participant,apellido}',
          'talla_playera',s.effective#>>'{participant,talla_playera}') as participant,
        coalesce(a.present,false) as attended,
        actv_payments.registration_entry_allowed(r.id) and a.registration_id is null as can_mark_attendance
      from public.inscripciones r join actv_payments.registration_snapshots s on s.registration_id=r.id
      left join actv_payments.attendance_state a on a.registration_id=r.id
      where r.evento_id=p_event_id
    ), filtered as (
      select * from records where position(lower(p_query) in lower(concat_ws(' ',folio_asignado,participant->>'nombre',participant->>'apellido')))>0
        and (p_filter='all' or (p_filter='present' and attended) or (p_filter='unrecorded' and not attended))
    ), numbered as (select *,row_number() over(order by
      case when p_sort='folio_asc' then folio_asignado end asc,
      case when p_sort='folio_desc' then folio_asignado end desc,
      case when p_sort='nombre_asc' then concat_ws(' ',participant->>'nombre',participant->>'apellido') end asc,
      case when p_sort='nombre_desc' then concat_ws(' ',participant->>'nombre',participant->>'apellido') end desc,id) as ord from filtered),
    paged as (select * from numbered order by ord offset p_offset limit p_limit)
    select (select count(*) from filtered),coalesce((select jsonb_agg(jsonb_build_object(
      'id',id,'folio_asignado',folio_asignado,'paquete_comprado',paquete_comprado,
      'atletas',participant,'attended',attended,'can_mark_attendance',can_mark_attendance) order by ord) from paged),'[]'::jsonb),
      (select jsonb_build_object('registrations',count(*),'attended',count(*) filter(where attended)) from records)
      into v_total,v_rows,v_stats;
    return jsonb_build_object('rows',v_rows,'total',v_total,'stats',v_stats,'can_sell',false,
      'can_record',coalesce(actv_payments.lifecycle(p_event_id)->>'phase','active')<>'cancelled' and (select fecha <= (now() at time zone 'America/Matamoros')::date from public.eventos where id=p_event_id));
  end if;
  with records as (
    select r.*,s.effective->'participant' as participant,s.effective->'event' as snapshot_event,coalesce(a.present,false) as attended,actv_payments.registration_entry_allowed(r.id) as entry_allowed,
      s.revision,s.provenance from public.inscripciones r
    join actv_payments.registration_snapshots s on s.registration_id=r.id
    left join actv_payments.attendance_state a on a.registration_id=r.id where r.evento_id=p_event_id
  ), filtered as (
    select * from records where (
        position(lower(p_query) in lower(concat_ws(' ',folio_asignado,participant->>'nombre',participant->>'apellido')))>0
        or (v_sell and actv_payments.phone_search_matches(participant->>'telefono',p_query)))
      and (p_filter='all' or (p_filter='pending' and not coalesce(kit_entregado,false))
        or (p_filter='delivered' and coalesce(kit_entregado,false)) or (p_filter='present' and attended)
        or (p_filter='unrecorded' and not attended))
  ), numbered as (select *,row_number() over(order by
      case when p_sort='folio_asc' then folio_asignado end asc,
      case when p_sort='folio_desc' then folio_asignado end desc,
      case when p_sort='fecha_asc' then created_at end asc,
      case when p_sort='fecha_desc' then created_at end desc,
      case when p_sort='nombre_asc' then concat_ws(' ',participant->>'nombre',participant->>'apellido') end asc,
      case when p_sort='nombre_desc' then concat_ws(' ',participant->>'nombre',participant->>'apellido') end desc,id) as ord from filtered
  ), paged as (select * from numbered order by ord offset p_offset limit p_limit)
  select (select count(*) from filtered),coalesce((select jsonb_agg(jsonb_build_object(
      'id',id,'registration_id',id,'atleta_id',atleta_id,'evento_id',evento_id,'folio_asignado',folio_asignado,
      'created_at',created_at,'kit_entregado',kit_entregado,'foto_evidencia',case when v_sell then foto_evidencia end,
      'evidence_state',case
        when nullif(btrim(paged.foto_evidencia),'') is null then 'none'
        when exists(select from public.inscripciones other
          where md5(other.foto_evidencia)=md5(paged.foto_evidencia)
            and other.foto_evidencia=paged.foto_evidencia and other.id<>paged.id) then 'ambiguous'
        when exists(select from actv_payments.kit_evidence k
          join storage.objects o on o.bucket_id='evidencias_kits' and o.name=k.object_path
          where k.registration_id=paged.id and k.event_id=paged.evento_id and k.state='committed'
            and (k.legacy and k.legacy_reference=paged.foto_evidencia
              or not k.legacy and paged.foto_evidencia='actv-evidence:'||k.id::text))
          then 'confirmed'
        when paged.foto_evidencia like 'actv-evidence:%' or exists(select from actv_payments.kit_evidence k
          where k.registration_id=paged.id and k.event_id=paged.evento_id and k.state='committed'
            and k.legacy and k.legacy_reference=paged.foto_evidencia) then 'missing'
        else 'historical_reference' end,
      'paquete_comprado',paquete_comprado,'monto_pagado',case when v_sell then monto_pagado end,
      'actv_eligible',actv_eligible,'entry_allowed',entry_allowed,'attended',attended,'atletas',participant,'revision',revision,'provenance',provenance,
      'eventos',jsonb_build_object('nombre_carrera',snapshot_event->>'name','fecha',snapshot_event->>'date'),
      'perfiles',case when v_sell then (select jsonb_build_object('nombre_completo',nombre_completo) from public.perfiles where id=usuario_id) end)
      order by ord) from paged),'[]'::jsonb),
    (select jsonb_build_object('registrations',count(*),'eligible',count(*) filter(where entry_allowed),
      'legacy_unknown',count(*) filter(where actv_eligible is null),'ineligible',count(*) filter(where not entry_allowed),
      'kits',count(*) filter(where kit_entregado),'attended',count(*) filter(where attended)) from records)
    into v_total,v_rows,v_stats;
  return jsonb_build_object('rows',v_rows,'total',v_total,'stats',v_stats,'can_sell',v_sell,
    'can_record',coalesce(actv_payments.lifecycle(p_event_id)->>'phase','active')<>'cancelled' and (select fecha <= (now() at time zone 'America/Matamoros')::date from public.eventos where id=p_event_id));
end $$;

notify pgrst,'reload schema';
commit;
