begin;

-- Keep single-owner accounts operational. Shared teams require explicit finance delegation.
alter table actv_payments.members add column payment_admin boolean not null default false;
update actv_payments.members m set payment_admin=true where not exists (
  select from actv_payments.members other
  where other.organizer_id=m.organizer_id and other.user_id<>m.user_id
);

-- Attendance remains available to event operators regardless of financial access.
create or replace function actv_payments.can_record_attendance(p_user uuid,p_event uuid)
returns boolean language sql stable set search_path='' as $$
  select exists (
    select from actv_payments.events e where e.event_id=p_event
      and (actv_payments.is_manager(p_user) or exists(
          select from actv_payments.members m where m.user_id=p_user and m.organizer_id=e.organizer_id) or actv_payments.can_sell(p_user,e.event_id))
  )
$$;

-- Provider choice, account connection and OAuth callbacks all recheck this grant.
create or replace function actv_payments.can_manage(p_user uuid,p_organizer uuid) returns boolean
language sql stable set search_path='' as $$
  select actv_payments.is_manager(p_user) or exists (
    select from actv_payments.members where organizer_id=p_organizer and user_id=p_user and payment_admin
  )
$$;

create or replace function public.actv_organizer_signup(p_name text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_user uuid := auth.uid();
  v_name text := btrim(p_name);
  v_organizer actv_payments.organizers;
begin
  if actv_payments.verified_email(v_user) is null then
    raise exception 'Confirma tu correo para continuar' using errcode='42501';
  end if;
  if v_name is null or char_length(v_name) not between 3 and 100 then
    raise exception 'Escribe un nombre de organizador válido' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user::text, 11600));
  select o.* into v_organizer from actv_payments.members m
    join actv_payments.organizers o on o.id=m.organizer_id
    where m.user_id=v_user order by o.id limit 1;
  if not found then
    insert into public.perfiles (id,email,rol)
      values (v_user,actv_payments.verified_email(v_user),'Cajero') on conflict (id) do nothing;
    insert into actv_payments.organizers (name) values (v_name) returning * into v_organizer;
    insert into actv_payments.members (organizer_id,user_id,payment_admin) values (v_organizer.id,v_user,true);
  end if;
  return jsonb_build_object('organizer_id',v_organizer.id,'name',v_organizer.name);
end $$;

create function actv_payments.prevent_race_transfer() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.organizer_id is distinct from old.organizer_id then
    raise exception 'El organizador de una carrera no se puede sustituir' using errcode='23514';
  end if;
  return new;
end $$;
revoke all on function actv_payments.prevent_race_transfer() from public,anon,authenticated,service_role;
create trigger actv_race_owner_immutable before update of organizer_id on actv_payments.events
for each row execute function actv_payments.prevent_race_transfer();

-- A new staff assignment never inherits custody from an old assignment.
alter table actv_payments.staff_events add column issue_kit boolean not null default false;

create function actv_payments.can_issue_kit(p_user uuid,p_event uuid) returns boolean
language sql stable set search_path='' as $$
  select actv_payments.is_manager(p_user) or exists (
    select from actv_payments.staff_events a join actv_payments.staff s using(user_id)
    where a.user_id=p_user and a.event_id=p_event and a.issue_kit
      and s.active and s.role='cashier' and not s.all_events
  )
$$;
revoke all on function actv_payments.can_issue_kit(uuid,uuid) from public,anon,authenticated,service_role;

create function public.actv_set_kit_access(p_user uuid,p_event uuid,p_allowed boolean) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(20261126,12100);
  if not actv_payments.is_manager(auth.uid()) then raise insufficient_privilege; end if;
  if p_allowed is null or not exists(
    select from actv_payments.staff s join actv_payments.staff_events a using(user_id)
    where s.user_id=p_user and s.active and s.role='cashier' and not s.all_events and a.event_id=p_event
  ) then raise exception 'Asigna primero la carrera al cajero' using errcode='22023'; end if;
  update actv_payments.staff_events set issue_kit=p_allowed
    where user_id=p_user and event_id=p_event and issue_kit is distinct from p_allowed;
  if found then
    insert into actv_payments.staff_audit(target_user,actor_user,before_state,after_state)
      values(p_user,auth.uid(),jsonb_build_object('event_id',p_event,'issue_kit',not p_allowed),
        jsonb_build_object('event_id',p_event,'issue_kit',p_allowed));
  end if;
  return p_allowed;
end $$;
revoke all on function public.actv_set_kit_access(uuid,uuid,boolean) from public,anon,service_role;
grant execute on function public.actv_set_kit_access(uuid,uuid,boolean) to authenticated;

create or replace function public.actv_list_staff() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not actv_payments.is_manager(auth.uid()) then
    raise exception 'Acción reservada para administración' using errcode='42501';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'id',u.id,'email',u.email,'nombre_completo',coalesce(p.nombre_completo,u.raw_user_meta_data->>'nombre_completo',u.email),
    'telefono',coalesce(p.telefono,u.raw_user_meta_data->>'telefono',''),
    'rol',case when s.user_id is null then 'Cajero' when not s.active then 'Sin acceso'
      when s.role='manager' then 'Administrador' when s.role='moderator' then 'Moderador'
      when s.all_events then 'PDV ACTV' else 'Cajero' end,
    'eventos_asignados',coalesce((select jsonb_agg(event_id order by event_id)
      from actv_payments.staff_events where user_id=u.id),'[]'),
    'kit_events',coalesce((select jsonb_agg(event_id order by event_id)
      from actv_payments.staff_events where user_id=u.id and issue_kit),'[]'),
    'staff_active',coalesce(s.active,false),'staff_pending',s.user_id is null
  ) order by p.nombre_completo,u.id),'[]') from auth.users u left join public.perfiles p on p.id=u.id
    left join actv_payments.staff s on s.user_id=u.id
    where s.user_id is not null or coalesce(u.raw_app_meta_data->>'actv_staff_identity','')='true');
end $$;

create or replace function public.actv_kit_evidence(p_operator uuid,p_registration uuid,p_request uuid,p_action text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,actv_payments as $$
declare r public.inscripciones; e actv_payments.kit_evidence; path text; begin
  if p_action in ('reserve','finalize') then
    perform pg_advisory_xact_lock(20261126,12100);
    select * into r from public.inscripciones where id=p_registration for update;
  else
    select * into r from public.inscripciones where id=p_registration;
  end if;
  if r.id is null then raise no_data_found; end if;
  if p_action='view' then
    if not actv_payments.is_manager(p_operator) then raise insufficient_privilege; end if;
  elsif not actv_payments.can_issue_kit(p_operator,r.evento_id) then
    raise insufficient_privilege;
  end if;
  if p_action='view' then
    select * into e from actv_payments.kit_evidence where registration_id=r.id and state='committed' and superseded_at is null;
    if e.id is null then raise no_data_found using message='Evidence reference requires origin-approved adoption'; end if;
    return jsonb_build_object('id',e.id,'path',e.object_path,'state',e.state,'actor',e.actor_id,'committed_at',e.committed_at,'legacy',e.legacy,'legal_hold',e.legal_hold);
  end if;
  if p_action not in ('reserve','finalize','status') or p_request is null then raise invalid_parameter_value; end if;
  if p_action in ('reserve','finalize') then
    select * into e from actv_payments.kit_evidence where id=p_request for update;
  else
    select * into e from actv_payments.kit_evidence where id=p_request;
  end if;
  if e.id is not null and (e.registration_id<>r.id or e.actor_id is distinct from p_operator) then raise insufficient_privilege; end if;
  if p_action='reserve' and e.id is null then
    if coalesce(r.kit_entregado,false) or not actv_payments.kit_pickup_allowed(r.id) then raise check_violation using message='Registration unavailable'; end if;
    path:=r.evento_id::text||'/'||r.id::text||'/'||p_request::text||'.jpg';
    insert into actv_payments.kit_evidence(id,registration_id,event_id,object_path,actor_id,requested_at,state)
    values(p_request,r.id,r.evento_id,path,p_operator,now(),'reserved') returning * into e;
  end if;
  if e.id is null then raise no_data_found; end if;
  if p_action='finalize' and e.state='reserved' then
    if coalesce(r.kit_entregado,false) or not actv_payments.kit_pickup_allowed(r.id) then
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
    and case when p_upload then e.state='reserved' and e.actor_id=auth.uid()
      and actv_payments.can_issue_kit(auth.uid(),e.event_id)
    else actv_payments.is_manager(auth.uid()) and e.state='committed' end);
end $$;

create or replace function actv_payments.operations_roster(p_event_id uuid,p_query text,p_offset integer,
  p_limit integer,p_filter text,p_sort text,p_include_stats boolean) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  v_issue boolean:=actv_payments.can_issue_kit(auth.uid(),p_event_id);
  v_review boolean:=actv_payments.is_manager(auth.uid());
  v_sell boolean; v_rows jsonb; v_total bigint; v_stats jsonb; v_registration uuid;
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
      where r.evento_id=p_event_id and (p_include_stats or r.id=v_registration)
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
    return jsonb_build_object('rows',v_rows,'total',v_total,'stats',case when p_include_stats then v_stats else null end,'can_sell',false,
      'can_record',coalesce(actv_payments.lifecycle(p_event_id)->>'phase','active')<>'cancelled' and (select fecha <= (now() at time zone 'America/Matamoros')::date from public.eventos where id=p_event_id));
  end if;
  with records as (
    select r.*,s.effective->'participant' as participant,s.effective->'event' as snapshot_event,coalesce(a.present,false) as attended,actv_payments.registration_entry_allowed(r.id) as entry_allowed,
      s.revision,s.provenance from public.inscripciones r
    join actv_payments.registration_snapshots s on s.registration_id=r.id
    left join actv_payments.attendance_state a on a.registration_id=r.id where r.evento_id=p_event_id and (p_include_stats or r.id=v_registration)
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
      'created_at',created_at,'kit_entregado',kit_entregado,'foto_evidencia',case when v_review then foto_evidencia end,
      'kit_pickup_allowed',v_issue and entry_allowed and (actv_order_item_id is not null or actv_payments.kit_legacy_approved(paged.id)),
      'kit_legacy_review_allowed',entry_allowed and actv_order_item_id is null and actv_eligible is null,
      'kit_legacy_approved',actv_order_item_id is null and actv_payments.kit_legacy_approved(paged.id),
      'kit_revision',(select a.request_id from actv_payments.kit_delivery_audit a where a.registration_id=paged.id order by a.recorded_at desc,a.request_id desc limit 1),
      'kit_exception',coalesce((select a.action='confirm_without_photo' from actv_payments.kit_delivery_audit a where a.registration_id=paged.id order by a.recorded_at desc,a.request_id desc limit 1),false) and coalesce(paged.kit_entregado,false) and paged.foto_evidencia is null,
      'evidence_state',case when not v_review then 'restricted'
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
      'kits',count(*) filter(where kit_entregado),'kit_pending_eligible',count(*) filter(where not coalesce(kit_entregado,false) and entry_allowed and (actv_order_item_id is not null or actv_payments.kit_legacy_approved(records.id))),'kit_pending_review',count(*) filter(where not coalesce(kit_entregado,false) and not (entry_allowed and (actv_order_item_id is not null or actv_payments.kit_legacy_approved(records.id)))),'attended',count(*) filter(where attended)) from records)
    into v_total,v_rows,v_stats;
  return jsonb_build_object('rows',v_rows,'total',v_total,'stats',case when p_include_stats then v_stats else null end,'can_sell',v_sell,'can_issue_kit',v_issue,
    'can_record',coalesce(actv_payments.lifecycle(p_event_id)->>'phase','active')<>'cancelled' and (select fecha <= (now() at time zone 'America/Matamoros')::date from public.eventos where id=p_event_id));
end $$;

-- RLS filters rows, but a cashier could still request the raw photo column
-- directly through PostgREST. Keep the registration fields used by the till.
revoke select on public.inscripciones from authenticated;
revoke select(foto_evidencia) on public.inscripciones from authenticated;
do $$
declare visible text;
begin
  select string_agg(quote_ident(attname),',' order by attnum) into visible
  from pg_attribute where attrelid='public.inscripciones'::regclass
    and attnum>0 and not attisdropped and attname<>'foto_evidencia';
  execute format('grant select(%s) on public.inscripciones to authenticated',visible);
  if has_column_privilege('authenticated','public.inscripciones','foto_evidencia','select') then
    raise exception 'Unexpected direct photo access';
  end if;
end $$;

notify pgrst,'reload schema';
commit;
