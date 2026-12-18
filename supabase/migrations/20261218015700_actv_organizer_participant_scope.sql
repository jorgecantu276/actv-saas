begin;

-- Event membership is a narrow participant view, independent of staff sales
-- authority. Existing staff projections, payment checks, and raw table RLS
-- remain governed by their assigned-role policies.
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

create or replace function public.actv_registration_record(p_registration_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare event uuid; result jsonb; begin
  select evento_id into event from public.inscripciones where id=p_registration_id;
  if event is null or not actv_payments.registration_can_read(auth.uid(),event) then raise insufficient_privilege; end if;
  if actv_payments.can_sell(auth.uid(),event) then return actv_payments.registration_record(p_registration_id); end if;
  select jsonb_build_object('registration_id',r.id,'event_id',r.evento_id,'folio',r.folio_asignado,
    'effective',jsonb_build_object('participant',jsonb_build_object(
      'nombre',s.effective#>>'{participant,nombre}','apellido',s.effective#>>'{participant,apellido}',
      'talla_playera',s.effective#>>'{participant,talla_playera}'),
      'package',jsonb_build_object('name',r.paquete_comprado)),
    'attended',coalesce(a.present,false),'can_correct',false) into result
  from public.inscripciones r join actv_payments.registration_snapshots s on s.registration_id=r.id
  left join actv_payments.attendance_state a on a.registration_id=r.id where r.id=p_registration_id;
  return result;
end $$;

create or replace function public.actv_attendance_history(p_registration_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r public.inscripciones; begin
 select * into r from public.inscripciones where id=p_registration_id;
 if not actv_payments.can_operate_event(auth.uid(),r.evento_id) and not exists(select 1 from actv_payments.runner_entries where registration_id=r.id and user_id=auth.uid()) then raise insufficient_privilege; end if;
 if actv_payments.can_operate_event(auth.uid(),r.evento_id) and not actv_payments.can_sell(auth.uid(),r.evento_id) then
   return jsonb_build_object('registration_id',r.id,'present',coalesce((select present from actv_payments.attendance_state where registration_id=r.id),false),'can_correct',false);
 end if;
 return jsonb_build_object('registration_id',r.id,'present',coalesce((select present from actv_payments.attendance_state where registration_id=r.id),false),
 'revision',coalesce((select revision from actv_payments.attendance_state where registration_id=r.id),0),
 'original_observation',(select to_jsonb(a) from actv_payments.attendance a where registration_id=r.id),
 'can_correct',actv_payments.is_manager(auth.uid()),'entry_allowed',actv_payments.registration_entry_allowed(r.id),
 'corrections',coalesce((select jsonb_agg(to_jsonb(c) order by recorded_at,request_id) from actv_payments.attendance_corrections c where registration_id=r.id),'[]'::jsonb));
end $$;
create or replace function public.actv_organizer_attendance(p_event_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_sell boolean;
begin
  if not actv_payments.can_record_attendance(auth.uid(),p_event_id) then raise insufficient_privilege; end if;
  v_sell:=actv_payments.can_sell(auth.uid(),p_event_id);
  return (select jsonb_build_object('sales',count(*),'attended',count(*) filter(where coalesce(a.present,false)),
    'can_record',coalesce(actv_payments.lifecycle(p_event_id)->>'phase','active')<>'cancelled'
      and (select fecha<=(now() at time zone 'America/Matamoros')::date from public.eventos where id=p_event_id),
    'registrations',coalesce(jsonb_agg(jsonb_build_object('registration_id',r.id,'folio',r.folio_asignado,
      'name',concat_ws(' ',s.effective#>>'{participant,nombre}',s.effective#>>'{participant,apellido}'),
      'package',r.paquete_comprado,'shirt_size',s.effective#>>'{participant,talla_playera}',
      'attended',coalesce(a.present,false),'can_mark_attendance',actv_payments.registration_entry_allowed(r.id) and a.registration_id is null)
      || case when v_sell then jsonb_build_object('entry_allowed',actv_payments.registration_entry_allowed(r.id)) else '{}'::jsonb end
      order by r.folio_asignado),'[]'::jsonb))
    from public.inscripciones r join actv_payments.registration_snapshots s on s.registration_id=r.id
    left join actv_payments.attendance_state a on a.registration_id=r.id
    where r.evento_id=p_event_id and r.folio_asignado is not null);
end $$;

create or replace function public.actv_record_attendance(p_event_id uuid,p_registration_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$ begin
 perform pg_advisory_xact_lock(20261126,12100);
 if not actv_payments.can_record_attendance(auth.uid(),p_event_id) then raise insufficient_privilege; end if;
 perform from public.eventos where id=p_event_id and fecha<=(now() at time zone 'America/Matamoros')::date for share;
 if not found then raise exception 'Asistencia no disponible hoy' using errcode='P0002'; end if;
 perform from public.inscripciones where id=p_registration_id and evento_id=p_event_id for update;
 if not found or not actv_payments.registration_entry_allowed(p_registration_id) then
 raise exception 'Folio no vigente' using errcode='P0002'; end if;
 if exists(select 1 from actv_payments.attendance_state where registration_id=p_registration_id and not present) then
   if not actv_payments.can_sell(auth.uid(),p_event_id) then raise exception 'Folio no vigente' using errcode='P0002'; end if;
   raise exception 'La asistencia requiere una corrección auditada' using errcode='23514'; end if;
 insert into actv_payments.attendance(registration_id,recorded_by) values(p_registration_id,auth.uid()) on conflict do nothing;
 return true;
end $$;

notify pgrst,'reload schema';
commit;
