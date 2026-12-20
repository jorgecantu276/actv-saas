begin;
-- Physical kit custody corrections retain the original evidence and history.
-- Superseding does not delete photos or change an approved retention policy.
alter table actv_payments.kit_evidence add column superseded_at timestamptz;
drop index actv_payments.kit_evidence_one_committed;
create unique index kit_evidence_one_committed on actv_payments.kit_evidence(registration_id)
  where state='committed' and superseded_at is null;

create table actv_payments.kit_delivery_audit (
  request_id uuid primary key,
  registration_id uuid not null references public.inscripciones(id),
  event_id uuid not null references public.eventos(id),
  actor_id uuid not null references auth.users(id),
  action text not null check(action in ('reset','confirm_without_photo')),
  reason text not null check(length(reason) between 8 and 500),
  prior_delivered boolean,
  prior_reference text,
  prior_evidence_id uuid references actv_payments.kit_evidence(id),
  prior_revision uuid,
  recorded_at timestamptz not null default clock_timestamp()
);
create index kit_delivery_audit_registration on actv_payments.kit_delivery_audit(registration_id,recorded_at desc,request_id desc);
alter table actv_payments.kit_delivery_audit enable row level security;
revoke all on actv_payments.kit_delivery_audit from public,anon,authenticated,service_role;
create trigger actv_kit_delivery_audit_immutable before update or delete on actv_payments.kit_delivery_audit
for each row execute function actv_payments.guard_registration_audit();

create function public.actv_correct_kit_delivery(p_event_id uuid,p_registration_id uuid,p_request_id uuid,
  p_action text,p_reason text,p_expected_delivered boolean,p_expected_reference text,p_expected_revision uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.inscripciones; e actv_payments.kit_evidence; a actv_payments.kit_delivery_audit; prior_revision uuid;
  reason text:=btrim(coalesce(p_reason,'')); delivered boolean;
begin
  perform pg_advisory_xact_lock(20261126,12100);
  if not actv_payments.is_manager(auth.uid()) then raise insufficient_privilege; end if;
  if p_request_id is null or p_event_id is null or p_registration_id is null or p_action is null
     or p_action not in ('reset','confirm_without_photo') or length(reason) not between 8 and 500 then
    raise exception 'Indica el motivo y confirma la entrega física' using errcode='22023'; end if;
  select * into r from public.inscripciones where id=p_registration_id and evento_id=p_event_id for update;
  if r.id is null then raise exception 'Folio no disponible para esta carrera' using errcode='42501'; end if;
  select * into a from actv_payments.kit_delivery_audit where request_id=p_request_id;
  if found then
    if (a.registration_id,a.event_id,a.actor_id,a.action,a.reason,a.prior_delivered,a.prior_reference,a.prior_revision)
      is distinct from (p_registration_id,p_event_id,auth.uid(),p_action,reason,p_expected_delivered,p_expected_reference,p_expected_revision) then
      raise exception 'La solicitud de corrección no coincide' using errcode='23514'; end if;
    return jsonb_build_object('request_id',a.request_id,'action',a.action,'recorded',true);
  end if;
  select request_id into prior_revision from actv_payments.kit_delivery_audit where registration_id=r.id
    order by recorded_at desc,request_id desc limit 1;
  if (r.kit_entregado,r.foto_evidencia,prior_revision) is distinct from (p_expected_delivered,p_expected_reference,p_expected_revision) then
    raise exception 'La entrega cambió. Actualiza el folio antes de corregir.' using errcode='PT409'; end if;
  delivered:= p_action='confirm_without_photo';
  if (p_action='reset' and not coalesce(r.kit_entregado,false))
    or (delivered and (coalesce(r.kit_entregado,false) or not actv_payments.registration_entry_allowed(r.id))) then
    raise exception 'La corrección no corresponde al estado actual del folio.' using errcode='23514'; end if;
  select * into e from actv_payments.kit_evidence where registration_id=r.id and state='committed' and superseded_at is null for update;
  if e.id is not null then update actv_payments.kit_evidence set superseded_at=clock_timestamp() where id=e.id; end if;
  -- Existing competing upload attempts can never recreate an overridden delivery.
  update actv_payments.kit_evidence set state='rejected' where registration_id=r.id and state='reserved';
  insert into actv_payments.kit_delivery_audit(request_id,registration_id,event_id,actor_id,action,reason,prior_delivered,prior_reference,prior_evidence_id,prior_revision)
    values(p_request_id,r.id,r.evento_id,auth.uid(),p_action,reason,r.kit_entregado,r.foto_evidencia,e.id,prior_revision);
  update public.inscripciones set kit_entregado=delivered,foto_evidencia=null where id=r.id;
  return jsonb_build_object('request_id',p_request_id,'action',p_action,'recorded',true);
end $$;
revoke all on function public.actv_correct_kit_delivery(uuid,uuid,uuid,text,text,boolean,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.actv_correct_kit_delivery(uuid,uuid,uuid,text,text,boolean,text,uuid) to authenticated;

create function public.actv_kit_delivery_history(p_event_id uuid,p_registration_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not actv_payments.is_manager(auth.uid()) or not exists(select 1 from public.inscripciones
      where id=p_registration_id and evento_id=p_event_id) then raise insufficient_privilege; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('action',a.action,'reason',a.reason,'recorded_at',a.recorded_at,
    'actor_name',p.nombre_completo,'prior_photo',a.prior_reference is not null or a.prior_evidence_id is not null)
    order by a.recorded_at desc,a.request_id desc) from actv_payments.kit_delivery_audit a
    left join public.perfiles p on p.id=a.actor_id where a.registration_id=p_registration_id),'[]'::jsonb);
end $$;
revoke all on function public.actv_kit_delivery_history(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.actv_kit_delivery_history(uuid,uuid) to authenticated;


create or replace function public.actv_kit_evidence(p_operator uuid,p_registration uuid,p_request uuid,p_action text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,actv_payments as $$
declare r public.inscripciones; e actv_payments.kit_evidence; path text; begin
  perform pg_advisory_xact_lock(20261126,12100);
  select * into r from public.inscripciones where id=p_registration for update;
  if r.id is null then raise no_data_found; end if;
  if not actv_payments.can_sell(p_operator,r.evento_id) then raise insufficient_privilege; end if;
  if p_action='view' then
    select * into e from actv_payments.kit_evidence where registration_id=r.id and state='committed' and superseded_at is null;
    if e.id is null then raise no_data_found using message='Evidence reference requires origin-approved adoption'; end if;
    return jsonb_build_object('id',e.id,'path',e.object_path,'state',e.state,'actor',e.actor_id,'committed_at',e.committed_at,'legacy',e.legacy,'legal_hold',e.legal_hold);
  end if;
  if p_action not in ('reserve','finalize','status') or p_request is null then raise invalid_parameter_value; end if;
  select * into e from actv_payments.kit_evidence where id=p_request for update;
  if e.id is not null and (e.registration_id<>r.id or e.actor_id is distinct from p_operator) then raise insufficient_privilege; end if;
  if p_action='reserve' and e.id is null then
    if coalesce(r.kit_entregado,false) or not actv_payments.registration_entry_allowed(r.id) then raise check_violation using message='Registration unavailable'; end if;
    path:=r.evento_id::text||'/'||r.id::text||'/'||p_request::text||'.jpg';
    insert into actv_payments.kit_evidence(id,registration_id,event_id,object_path,actor_id,requested_at,state)
    values(p_request,r.id,r.evento_id,path,p_operator,now(),'reserved') returning * into e;
  end if;
  if e.id is null then raise no_data_found; end if;
  if p_action='finalize' and e.state='reserved' then
    if coalesce(r.kit_entregado,false) or not actv_payments.registration_entry_allowed(r.id) then
      update actv_payments.kit_evidence set state='rejected' where id=e.id returning * into e;
    else
      if not exists(select 1 from storage.objects where bucket_id='evidencias_kits' and name=e.object_path) then
        raise check_violation using message='Evidence upload required';
      end if;
      update public.inscripciones set kit_entregado=true,foto_evidencia='actv-evidence:'||e.id::text where id=r.id;
      update actv_payments.kit_evidence set state='committed',committed_at=now() where id=e.id returning * into e;
    end if;
  end if;
  return jsonb_build_object('id',e.id,'path',e.object_path,'state',case when e.superseded_at is not null then 'superseded' else e.state end,'actor',e.actor_id,'committed_at',e.committed_at);
end $$;

create or replace function public.actv_evidence_storage_access(p_path text,p_upload boolean) returns boolean
language plpgsql security definer set search_path=pg_catalog,public,actv_payments as $$ begin
  -- Lock an upload reservation until the Storage transaction completes. Cleanup
  -- takes the conflicting evidence lock before retiring a stale reservation.
  if p_upload then perform 1 from actv_payments.kit_evidence where object_path=p_path for share; end if;
  return exists(select 1 from actv_payments.kit_evidence e where e.object_path=p_path
    and actv_payments.can_sell(auth.uid(),e.event_id)
    and case when p_upload then e.state='reserved' and e.actor_id=auth.uid()
      else (e.state='committed' and (e.superseded_at is null or actv_payments.is_manager(auth.uid()))) or (e.state='reserved' and e.actor_id=auth.uid()) end);
end
$$;

create or replace function public.actv_operations_roster(p_event_id uuid,p_query text default '',p_offset integer default 0,
  p_limit integer default 50,p_filter text default 'all',p_sort text default 'folio_asc') returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_sell boolean; v_rows jsonb; v_total bigint; v_stats jsonb; v_registration uuid;
begin
  if not actv_payments.can_operate_event(auth.uid(),p_event_id) then raise exception 'Evento no asignado' using errcode='42501'; end if;
  if p_offset is null or p_offset<0 or p_offset>1000000 or p_limit is null or p_limit not between 1 and 100
    or p_query is null or length(p_query)>120 or p_filter is null or p_filter not in ('all','pending','delivered','present','unrecorded')
    or p_sort is null or p_sort not in ('folio_asc','folio_desc','fecha_asc','fecha_desc','nombre_asc','nombre_desc')
    then raise exception 'Página inválida' using errcode='22023'; end if;
  -- Versioned receipt QR codes identify an exact registration and race.
  -- The same numeric folio can legitimately exist in many events.
  if p_query like 'ACTV1|%' then
    if p_query !~ '^ACTV1[|][0-9a-fA-F-]{36}[|][0-9a-fA-F-]{36}$' then
      raise exception 'Código de folio inválido' using errcode='22023';
    end if;
    begin
      if split_part(p_query,'|',2)::uuid<>p_event_id then
        raise exception 'El código pertenece a otra carrera. Cambia de carrera antes de continuar.' using errcode='22023';
      end if;
      v_registration:=split_part(p_query,'|',3)::uuid;
    exception when invalid_text_representation then raise exception 'Código de folio inválido' using errcode='22023'; end;
  end if;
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
      select * from records where (case when v_registration is not null then id=v_registration else position(lower(p_query) in lower(concat_ws(' ',folio_asignado,participant->>'nombre',participant->>'apellido')))>0 end)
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
    select * from records where (case when v_registration is not null then id=v_registration else (position(lower(p_query) in lower(concat_ws(' ',folio_asignado,participant->>'nombre',participant->>'apellido')))>0
        or (v_sell and actv_payments.phone_search_matches(participant->>'telefono',p_query))) end)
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
      'kit_revision',(select a.request_id from actv_payments.kit_delivery_audit a where a.registration_id=paged.id order by a.recorded_at desc,a.request_id desc limit 1),
      'kit_exception',coalesce((select a.action='confirm_without_photo' from actv_payments.kit_delivery_audit a where a.registration_id=paged.id order by a.recorded_at desc,a.request_id desc limit 1),false) and coalesce(paged.kit_entregado,false) and paged.foto_evidencia is null,
      'evidence_state',case
        when nullif(btrim(paged.foto_evidencia),'') is null then 'none'
        when exists(select from public.inscripciones other
          where md5(other.foto_evidencia)=md5(paged.foto_evidencia)
            and other.foto_evidencia=paged.foto_evidencia and other.id<>paged.id) then 'ambiguous'
        when exists(select from actv_payments.kit_evidence k
          join storage.objects o on o.bucket_id='evidencias_kits' and o.name=k.object_path
          where k.registration_id=paged.id and k.event_id=paged.evento_id and k.state='committed' and k.superseded_at is null
            and (k.legacy and k.legacy_reference=paged.foto_evidencia
              or not k.legacy and paged.foto_evidencia='actv-evidence:'||k.id::text))
          then 'confirmed'
        when paged.foto_evidencia like 'actv-evidence:%' or exists(select from actv_payments.kit_evidence k
          where k.registration_id=paged.id and k.event_id=paged.evento_id and k.state='committed' and k.superseded_at is null
            and k.legacy and k.legacy_reference=paged.foto_evidencia) then 'missing'
        else 'historical_reference' end,
      'paquete_comprado',paquete_comprado,'monto_pagado',case when v_sell then monto_pagado end,
      'actv_eligible',actv_eligible,'entry_allowed',entry_allowed,'attended',attended,'atletas',participant,'revision',revision,'provenance',provenance,
      'eventos',jsonb_build_object('nombre_carrera',snapshot_event->>'name','fecha',snapshot_event->>'date'),
      'perfiles',case when v_sell then (select jsonb_build_object('nombre_completo',nombre_completo) from public.perfiles where id=usuario_id) end)
      order by ord) from paged),'[]'::jsonb),
    (select jsonb_build_object('registrations',count(*),'eligible',count(*) filter(where entry_allowed),
      'legacy_unknown',count(*) filter(where actv_eligible is null),'ineligible',count(*) filter(where not entry_allowed),
      'kits',count(*) filter(where kit_entregado),'kit_pending_eligible',count(*) filter(where not coalesce(kit_entregado,false) and entry_allowed),'kit_pending_review',count(*) filter(where not coalesce(kit_entregado,false) and not entry_allowed),'attended',count(*) filter(where attended)) from records)
    into v_total,v_rows,v_stats;
  return jsonb_build_object('rows',v_rows,'total',v_total,'stats',v_stats,'can_sell',v_sell,
    'can_record',coalesce(actv_payments.lifecycle(p_event_id)->>'phase','active')<>'cancelled' and (select fecha <= (now() at time zone 'America/Matamoros')::date from public.eventos where id=p_event_id));
end $$;
notify pgrst,'reload schema';
commit;
