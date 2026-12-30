begin;

-- Search the same fields as the legacy literal substring predicate. Keep
-- extension objects outside the PostgREST schema, including on a fresh install.
create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;

create index actv_athlete_search_text on public.atletas using gin
  (lower(nombre||' '||apellido||' '||telefono||coalesce(' '||club,'')) extensions.gin_trgm_ops);
create index actv_athlete_phone_digits on public.atletas (regexp_replace(telefono,'[^0-9]','','g'));
create index actv_recent_counter_orders on actv_payments.orders (operator,created_at desc,id desc)
  where channel in ('cash','terminal');
create index actv_organizer_membership on actv_payments.members (user_id,organizer_id);
create index actv_organizer_races on actv_payments.events (organizer_id,event_id);
create index actv_personal_entries on actv_payments.runner_entries (user_id,registration_id);
create index actv_recent_health_incidents on actv_payments.health_incidents (live_mode,observed_at desc,id desc);


CREATE OR REPLACE FUNCTION public.actv_operations_athletes(p_query text DEFAULT ''::text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_result jsonb;
  digits text;
  phones text[] := '{}';
  pattern text;
begin
  if actv_payments.role(auth.uid()) is null then raise exception 'Personal requerido' using errcode='42501'; end if;
  if p_offset is null or p_offset<0 or p_offset>1000000 or p_limit is null or p_limit not between 1 and 100
    or p_query is null or length(p_query)>120 then raise exception 'Página inválida' using errcode='22023'; end if;
  -- Escape LIKE metacharacters so a user-entered % or _ remains literal.
  pattern := '%' || replace(replace(replace(lower(p_query),'!','!!'),'%','!%'),'_','!_') || '%';
  if p_query ~ '^[+0-9(). -]+$' then
    digits := regexp_replace(p_query,'[^0-9]','','g');
    if length(digits) between 7 and 15 then
      phones := case when length(digits)=10 then array[digits,'52'||digits,'1'||digits] else array[digits] end;
    end if;
  end if;
  with filtered as materialized (
    select a.* from public.atletas a
    where (p_query='' or
      lower(a.nombre||' '||a.apellido||' '||a.telefono||coalesce(' '||a.club,'')) like pattern escape '!'
      or regexp_replace(a.telefono,'[^0-9]','','g')=any(phones))
  ), paged as (
    select * from filtered order by apellido,nombre,id offset p_offset limit p_limit
  )
  select jsonb_build_object('total',(select count(*) from filtered),
    'rows',coalesce((select jsonb_agg(to_jsonb(x) order by x.apellido,x.nombre,x.id) from paged x),'[]'::jsonb))
    into v_result;
  return v_result;
end $$;

CREATE OR REPLACE FUNCTION public.actv_operations_athletes_page(p_query text DEFAULT ''::text, p_club text DEFAULT ''::text, p_sort text DEFAULT 'nombre_asc'::text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_result jsonb;
  digits text;
  phones text[] := '{}';
  pattern text;
begin
  if actv_payments.role(auth.uid()) is null then raise exception 'Personal requerido' using errcode='42501'; end if;
  if p_offset is null or p_offset<0 or p_offset>1000000 or p_limit is null or p_limit not between 1 and 100
    or p_query is null or length(p_query)>120 or p_club is null or length(p_club)>256
    or p_sort is null or p_sort not in ('nombre_asc','nombre_desc','recientes')
    then raise exception 'Página inválida' using errcode='22023'; end if;
  -- Escape LIKE metacharacters so a user-entered % or _ remains literal.
  pattern := '%' || replace(replace(replace(lower(p_query),'!','!!'),'%','!%'),'_','!_') || '%';
  if p_query ~ '^[+0-9(). -]+$' then
    digits := regexp_replace(p_query,'[^0-9]','','g');
    if length(digits) between 7 and 15 then
      phones := case when length(digits)=10 then array[digits,'52'||digits,'1'||digits] else array[digits] end;
    end if;
  end if;
  with filtered as materialized (
    select a from public.atletas a
    where (p_club='' or a.club=p_club) and (p_query='' or
      lower(a.nombre||' '||a.apellido||' '||a.telefono||coalesce(' '||a.club,'')) like pattern escape '!'
      or regexp_replace(a.telefono,'[^0-9]','','g')=any(phones))
  ), ordered as (
    select a,row_number() over(order by
      case when p_sort='nombre_asc' then lower((a).nombre) end asc nulls last,
      case when p_sort='nombre_asc' then lower((a).apellido) end asc nulls last,
      case when p_sort='nombre_desc' then lower((a).nombre) end desc nulls last,
      case when p_sort='nombre_desc' then lower((a).apellido) end desc nulls last,
      case when p_sort='recientes' then (a).created_at end desc nulls last,
      (a).id
    ) as ord from filtered
  ), paged as (select a,ord from ordered order by ord offset p_offset limit p_limit)
  select jsonb_build_object('total',(select count(*) from filtered),
    'rows',coalesce((select jsonb_agg(to_jsonb(a) order by ord) from paged),'[]'::jsonb)) into v_result;
  return v_result;
end $$;

CREATE OR REPLACE FUNCTION actv_payments.operations_roster(p_event_id uuid, p_query text, p_offset integer, p_limit integer, p_filter text, p_sort text, p_include_stats boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_issue boolean:=actv_payments.can_issue_kit(auth.uid(),p_event_id);
  v_review boolean:=actv_payments.is_manager(auth.uid());
  v_sell boolean; v_rows jsonb; v_total bigint; v_stats jsonb; v_registration uuid;
  v_digits text;
  v_phones text[] := '{}';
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
  if v_sell and p_query ~ '^[+0-9(). -]+$' then
    v_digits := regexp_replace(p_query,'[^0-9]','','g');
    if length(v_digits) between 7 and 15 then
      v_phones := case when length(v_digits)=10 then array[v_digits,'52'||v_digits,'1'||v_digits] else array[v_digits] end;
    end if;
  end if;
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
        a.registration_id is null as unrecorded
      from public.inscripciones r join actv_payments.registration_snapshots s on s.registration_id=r.id
      left join actv_payments.attendance_state a on a.registration_id=r.id
      where r.evento_id=p_event_id and (p_include_stats or r.id=v_registration)
    ), filtered as (
      select * from records where (case when v_registration is not null then id=v_registration when p_query='' then true else position(lower(p_query) in lower(concat_ws(' ',folio_asignado,participant->>'nombre',participant->>'apellido')))>0 end)
        and (p_filter='all' or (p_filter='present' and attended) or (p_filter='unrecorded' and not attended))
    ), numbered as (select *,row_number() over(order by
      case when p_sort='folio_asc' then folio_asignado end asc,
      case when p_sort='folio_desc' then folio_asignado end desc,
      case when p_sort='nombre_asc' then concat_ws(' ',participant->>'nombre',participant->>'apellido') end asc,
      case when p_sort='nombre_desc' then concat_ws(' ',participant->>'nombre',participant->>'apellido') end desc,id) as ord from filtered),
    paged as (select * from numbered order by ord offset p_offset limit p_limit)
    select (select count(*) from filtered),coalesce((select jsonb_agg(jsonb_build_object(
      'id',id,'folio_asignado',folio_asignado,'paquete_comprado',paquete_comprado,
      'atletas',participant,'attended',attended,'can_mark_attendance',unrecorded and actv_payments.registration_entry_allowed(paged.id)) order by ord) from paged),'[]'::jsonb),
      (select jsonb_build_object('registrations',count(*),'attended',count(*) filter(where attended)) from records)
      into v_total,v_rows,v_stats;
    return jsonb_build_object('rows',v_rows,'total',v_total,'stats',case when p_include_stats then v_stats else null end,'can_sell',false,
      'can_record',coalesce(actv_payments.lifecycle(p_event_id)->>'phase','active')<>'cancelled' and (select fecha <= (now() at time zone 'America/Matamoros')::date from public.eventos where id=p_event_id));
  end if;
  -- Compute the ordinary captured path with joins. Keep all exceptions
  -- on the same authoritative eligibility path used during actual handover.
  with records as (
    select r.id,r.folio_asignado,r.created_at,r.kit_entregado,r.actv_eligible,r.actv_order_item_id,
      coalesce(audit.action='approve_legacy_pickup',false) as legacy_approved,
      audit.request_id as kit_revision,coalesce(audit.action='confirm_without_photo',false) as kit_exception,
      case when p_query<>'' or p_sort in ('nombre_asc','nombre_desc') then s.effective->'participant' end as search_person,
      coalesce(a.present,false) as attended,case
        when r.actv_order_item_id is null then
          nullif(btrim(r.folio_asignado),'') is not null and r.actv_eligible is null
          and r.monto_pagado::text ~ '^[0-9]+([.][0-9]+)?$'
          and exists(select from public.eventos where id=p_event_id)
          and not exists(select from actv_payments.event_lifecycle where event_id=p_event_id and phase='cancelled')
        when i.id is null or o.id is null then actv_payments.registration_entry_allowed(r.id)
        when c.order_id is null then false
        when o.mercadopago_disputed or o.mercadopago_refunded<>0
          or exists(select from actv_payments.participant_refund_requests rr where rr.order_id=i.order_id)
          or exists(select from actv_payments.adjustments adj where
            (adj.account_id,adj.live_mode,adj.payment_id)=(c.account_id,c.live_mode,c.provider_payment_id))
          then actv_payments.registration_entry_allowed(r.id)
        else nullif(btrim(r.folio_asignado),'') is not null
          and not exists(select from actv_payments.event_lifecycle l where l.event_id=p_event_id and l.phase='cancelled')
      end as entry_allowed
    from public.inscripciones r
    join actv_payments.registration_snapshots s on s.registration_id=r.id
    left join lateral (
      select history.action,history.request_id from actv_payments.kit_delivery_audit history
      where history.registration_id=r.id order by history.recorded_at desc,history.request_id desc limit 1
    ) audit on true
    left join actv_payments.items i on i.id=r.actv_order_item_id
    left join actv_payments.orders o on o.id=i.order_id
    left join actv_payments.captures c on c.order_id=i.order_id
    left join actv_payments.attendance_state a on a.registration_id=r.id where r.evento_id=p_event_id and (p_include_stats or r.id=v_registration)
  ), filtered as (
    select * from records where (case when v_registration is not null then id=v_registration when p_query='' then true else (position(lower(p_query) in lower(concat_ws(' ',folio_asignado,search_person->>'nombre',search_person->>'apellido')))>0
        or (cardinality(v_phones)>0 and regexp_replace(search_person->>'telefono','[^0-9]','','g')=any(v_phones))) end)
      and (p_filter='all' or (p_filter='pending' and not coalesce(kit_entregado,false))
        or (p_filter='delivered' and coalesce(kit_entregado,false)) or (p_filter='present' and attended)
        or (p_filter='unrecorded' and not attended))
  ), ranked as (
    select id, row_number() over(order by
      case when p_sort='folio_asc' then folio_asignado end asc,
      case when p_sort='folio_desc' then folio_asignado end desc,
      case when p_sort='fecha_asc' then created_at end asc,
      case when p_sort='fecha_desc' then created_at end desc,
      case when p_sort='nombre_asc' then concat_ws(' ',search_person->>'nombre',search_person->>'apellido') end asc,
      case when p_sort='nombre_desc' then concat_ws(' ',search_person->>'nombre',search_person->>'apellido') end desc,id) as ord
    from filtered
  ), selected as (
    select * from ranked where ord > p_offset and ord <= p_offset+p_limit
  ), paged as (
    select f.*,selected.ord,r.atleta_id,r.evento_id,r.foto_evidencia,r.paquete_comprado,r.monto_pagado,r.usuario_id,
      s.effective->'participant' as participant,s.effective->'event' as snapshot_event,s.revision,s.provenance
    from selected join filtered f using(id)
    join public.inscripciones r on r.id=f.id
    join actv_payments.registration_snapshots s on s.registration_id=f.id
  )
  select (select count(*) from filtered),coalesce((select jsonb_agg(jsonb_build_object(
      'id',id,'registration_id',id,'atleta_id',atleta_id,'evento_id',evento_id,'folio_asignado',folio_asignado,
      'created_at',created_at,'kit_entregado',kit_entregado,'foto_evidencia',case when v_review then foto_evidencia end,
      'kit_pickup_allowed',v_issue and entry_allowed and (actv_order_item_id is not null or legacy_approved),
      'kit_legacy_review_allowed',entry_allowed and actv_order_item_id is null and actv_eligible is null,
      'kit_legacy_approved',actv_order_item_id is null and legacy_approved,
      'kit_revision',paged.kit_revision,
      'kit_exception',paged.kit_exception and coalesce(paged.kit_entregado,false) and paged.foto_evidencia is null,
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
      'kits',count(*) filter(where kit_entregado),'kit_pending_eligible',count(*) filter(where not coalesce(kit_entregado,false) and entry_allowed and (actv_order_item_id is not null or legacy_approved)),'kit_pending_review',count(*) filter(where not coalesce(kit_entregado,false) and not (entry_allowed and (actv_order_item_id is not null or legacy_approved))),'attended',count(*) filter(where attended)) from records)
    into v_total,v_rows,v_stats;
  return jsonb_build_object('rows',v_rows,'total',v_total,'stats',case when p_include_stats then v_stats else null end,'can_sell',v_sell,'can_issue_kit',v_issue,
    'can_record',coalesce(actv_payments.lifecycle(p_event_id)->>'phase','active')<>'cancelled' and (select fecha <= (now() at time zone 'America/Matamoros')::date from public.eventos where id=p_event_id));
end $$;

CREATE OR REPLACE FUNCTION actv_payments.runner_registrations(p_user uuid)
 RETURNS TABLE(registration_id uuid, event_id uuid, event_name text, event_date date, folio text, attended boolean, personal boolean, achievement_slug text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $$
 -- Resolve personal and purchaser access before reading the historical roster.
 with visible as (
   select registration_id from actv_payments.runner_entries where user_id=p_user
   union
   select reg.id from actv_payments.online_order_owners owner
   join actv_payments.orders o on o.id=owner.order_id and o.channel='online'
   join actv_payments.captures c on c.order_id=o.id
   join actv_payments.items i on i.order_id=o.id
   join public.inscripciones reg on reg.actv_order_item_id=i.id
   where owner.user_id=p_user and actv_payments.verified_email(p_user) is not null
 )
 select r.id,e.id,coalesce(s.effective#>>'{event,name}',e.nombre_carrera),
 case when coalesce(a.present,false) then coalesce(a.observed_event_date,(s.original#>>'{event,date}')::date,(s.effective#>>'{event,date}')::date,e.fecha) else e.fecha end,r.folio_asignado,
 coalesce(a.present,false) and own.registration_id is not null,own.registration_id is not null,own.achievement_slug
 from visible join public.inscripciones r on r.id=visible.registration_id join public.eventos e on e.id=r.evento_id
 left join actv_payments.registration_snapshots s on s.registration_id=r.id

 left join actv_payments.attendance_state a on a.registration_id=r.id
 left join actv_payments.runner_entries own on own.registration_id=r.id and own.user_id=p_user
 where r.folio_asignado is not null
$$;

CREATE OR REPLACE FUNCTION actv_payments.actv_payment_incident_page(p_live_mode boolean, p_offset integer, p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_queue jsonb; v_backlog jsonb;
begin
  if not actv_payments.is_manager(auth.uid()) then
    raise exception 'No autorizado' using errcode='42501';
  end if;
  if p_live_mode is null then
    raise exception 'Se requiere el modo de pago' using errcode='22023';
  end if;
  if p_offset is null or p_offset<0 or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Paginación inválida' using errcode='22023';
  end if;
  with expired as (
    select * from actv_payments.expired_payment_orders(p_live_mode)
  ), reviews as (
    select * from actv_payments.actionable_payment_reviews(p_live_mode)
  ), mp_attempts as (
    select * from actv_payments.overdue_mp_attempts(p_live_mode)
  ), flags as (
    select order_id,true as expired,false as review,false as mp_pending,false as mp_unmatched
      from expired where provider_reference
    union all
    select order_id,false,true,false,false from reviews
    union all
    select order_id,false,false,true,last_lookup_error='mercadopago_payment_not_found'
      from mp_attempts
  ), cases as (
    select order_id,bool_or(expired) as expired,bool_or(review) as review,
      bool_or(mp_pending) as mp_pending,coalesce(bool_or(mp_unmatched),false) as mp_unmatched
      from flags group by order_id
  ), sample as (
    select cases.*,o.created_at,o.payment_provider,
      coalesce(o.acceptance_context#>>'{event,name}',e.nombre_carrera) as event_name,
      o.amount,o.currency
      from cases join actv_payments.orders o on o.id=cases.order_id
      join public.eventos e on e.id=o.event_id
      order by o.created_at,cases.order_id offset p_offset limit p_limit
  )
  select jsonb_build_object('total',(select count(*) from cases),'offset',p_offset,'limit',p_limit,
    'orders',coalesce((select jsonb_agg(to_jsonb(s) order by s.created_at,s.order_id) from sample s),'[]'::jsonb)),
  jsonb_build_object(
    'provider_orders_overdue',(select count(*) from expired where provider_reference),
    'expired_orders_without_provider_reference',(select count(*) from expired where not provider_reference),
    'orders_require_review',(select count(*) from reviews),
    'mercadopago_attempts_overdue',(select count(*) from mp_attempts),
    'mercadopago_lookup_unmatched_overdue',(select count(*) from mp_attempts
      where last_lookup_error='mercadopago_payment_not_found'),
    'oldest_provider_order_age_seconds',(select floor(extract(epoch from(now()-min(created_at))))::bigint
      from expired where provider_reference),
    'oldest_expired_without_provider_reference_seconds',(select floor(extract(epoch from(now()-min(expires_at))))::bigint
      from expired where not provider_reference),
    'oldest_review_order_age_seconds',(select floor(extract(epoch from(now()-min(created_at))))::bigint from reviews)
  )
    into v_queue,v_backlog;
  return actv_payments.payment_health(p_live_mode)||jsonb_build_object(
    'backlog',v_backlog,'backlog_queue',v_queue,
    'settled_partial_refunds',(select count(*) from actv_payments.orders o
      where o.live_mode=p_live_mode and o.state='review' and actv_payments.settled_partial_refund(o.id)),
    'monitor',jsonb_build_object('notifications_enabled',(select (metrics->>'notifications_enabled')::boolean from actv_payments.health_samples where live_mode=p_live_mode order by observed_minute desc limit 1),
      'last_delivery_state',(select delivery_state from actv_payments.health_incidents where live_mode=p_live_mode order by observed_at desc,id desc limit 1)),
    'cash_custody',jsonb_build_object(
      'pending_tenders',(select count(*) from actv_payments.orders o
        left join actv_payments.cash_tender_intents t on t.order_id=o.id
        where o.live_mode=p_live_mode and o.channel='cash' and o.state='pending'
          and (o.expires_at<=now() or t.state in ('prepared','retained'))),
      'prepared_refunds',(select count(*) from actv_payments.cash_refund_preparations q
        join actv_payments.participant_refund_requests r on r.id=q.request_id
        join actv_payments.orders o on o.id=r.order_id
        where o.live_mode=p_live_mode and r.status in ('requested','pending','requires_action'))));
end $$;

-- Keep the global barrier exclusive for revocation, pauses, corrections,
-- cancellations and refunds. Routine stations can share the barrier because
-- each still locks its registration or order and shift; issuance locks the event.
-- Acquire the barrier before row locks, as in the previous definitions.

CREATE OR REPLACE FUNCTION public.actv_record_attendance(p_event_id uuid, p_registration_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$ begin
 perform pg_advisory_xact_lock_shared(20261126,12100);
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

CREATE OR REPLACE FUNCTION public.actv_kit_evidence(p_operator uuid, p_registration uuid, p_request uuid, p_action text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'actv_payments'
AS $$
declare r public.inscripciones; e actv_payments.kit_evidence; path text; begin
  if p_action in ('reserve','finalize') then
    perform pg_advisory_xact_lock_shared(20261126,12100);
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

CREATE OR REPLACE FUNCTION public.actv_prepare_cash_tender(p_order_id uuid, p_shift_id uuid, p_received bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare o actv_payments.orders; s actv_payments.shifts; t actv_payments.cash_tender_intents;
begin
 perform pg_advisory_xact_lock_shared(20261126,12100);
 select * into strict o from actv_payments.orders where id=p_order_id for update;
 if auth.uid() is null or o.channel<>'cash' or o.operator<>auth.uid() or not actv_payments.can_sell(auth.uid(),o.event_id)
 then raise insufficient_privilege; end if;
 select * into t from actv_payments.cash_tender_intents where order_id=o.id;
 if found then
  if (t.shift_id,t.tendered) is distinct from (p_shift_id,p_received) then raise exception 'Recepción preparada con otros datos'; end if;
  return to_jsonb(t)||jsonb_build_object('collection_allowed',false);
 end if;
 -- The shared lifecycle lock prevents a pause/cancellation racing this check.
 perform 1 from actv_payments.sales_control where singleton and not paused for share;
 if not found then raise exception 'Ventas pausadas. No recibas efectivo'; end if;
 if exists(select 1 from actv_payments.event_lifecycle l where l.event_id=o.event_id
       and (l.sales_paused or l.phase<>'scheduled')) then
   raise exception 'Ventas de esta carrera pausadas. No recibas efectivo';
 end if;
 if o.state<>'pending' or o.expires_at<=clock_timestamp() then raise exception 'Pedido vencido o cerrado'; end if;
 select * into strict s from actv_payments.shifts where id=p_shift_id for update;
 if s.operator<>auth.uid() or s.closed_at is not null then raise exception 'Caja no abierta'; end if;
 if p_received is null or p_received<o.amount or p_received>100000000 then raise exception 'Efectivo insuficiente o inválido'; end if;
 perform actv_payments.bind_cash_shift(s.id,o.live_mode);
 insert into actv_payments.cash_tender_intents(order_id,shift_id,tendered,prepared_by) values(o.id,s.id,p_received,auth.uid()) returning * into t;
 insert into actv_payments.cash_custody_audit(order_id,shift_id,actor,action,amount,reason)
 values(o.id,s.id,auth.uid(),'prepared',p_received,'Recepción autorizada; efectivo aún por confirmar');
 return to_jsonb(t)||jsonb_build_object('collection_allowed',true);
end $$;

CREATE OR REPLACE FUNCTION public.actv_confirm_cash(p_order_id uuid, p_shift_id uuid, p_received bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare o actv_payments.orders; s actv_payments.shifts; c actv_payments.captures; t actv_payments.cash_tender_intents;
begin
 perform pg_advisory_xact_lock_shared(20261126,12100);
 select * into strict o from actv_payments.orders where id=p_order_id for update;
 if o.channel<>'cash' or auth.uid() is null or o.operator<>auth.uid() or not actv_payments.can_sell(auth.uid(),o.event_id)
 then raise insufficient_privilege; end if;
 select * into c from actv_payments.captures where order_id=o.id;
 if found then
  if c.shift_id is distinct from p_shift_id or c.tendered is distinct from p_received then raise exception 'El pago ya está registrado con otros datos'; end if;
  return actv_payments.order_json(o.id);
 end if;
 if o.state<>'pending' or o.expires_at<=clock_timestamp() then raise exception 'Pedido vencido o cerrado'; end if;
 select * into strict s from actv_payments.shifts where id=p_shift_id for update;
 if s.operator<>auth.uid() or s.closed_at is not null then raise exception 'Caja no abierta'; end if;
 if p_received is null or p_received<o.amount or p_received>100000000 then raise exception 'Efectivo insuficiente o inválido'; end if;
 select * into t from actv_payments.cash_tender_intents where order_id=o.id;
 if not found then raise exception 'Prepara la recepción antes de recibir efectivo'; end if;
 if (t.state<>'prepared' or t.shift_id is distinct from s.id or t.tendered is distinct from p_received) then raise exception 'Recepción requiere revisión; no cobrar de nuevo'; end if;
 perform actv_payments.bind_cash_shift(s.id,o.live_mode);
 insert into actv_payments.captures(order_id,live_mode,shift_id,tendered,amount,currency) values(o.id,o.live_mode,s.id,p_received,o.amount,o.currency);
 update actv_payments.cash_tender_intents set state='captured' where order_id=o.id;
 insert into actv_payments.cash_custody_audit(order_id,shift_id,actor,action,amount,reason) values(o.id,s.id,auth.uid(),'captured',p_received,'Efectivo recibido confirmado');
 return actv_payments.issue(o.id);
end $$;


-- Reuse the exact published projection for a single edition, without hydrating
-- registration options for unrelated events. Neither wrapper exposes drafts.
CREATE OR REPLACE FUNCTION actv_payments.community_calendar(p_live_mode boolean, p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  where entry.published and (p_id is null or entry.id=p_id)
$function$;
revoke all on function actv_payments.community_calendar(boolean,uuid) from public,anon,authenticated,service_role;

create or replace function public.actv_public_community_calendar(p_live_mode boolean default false)
returns jsonb language sql stable security definer set search_path='' as $$
  select actv_payments.community_calendar(p_live_mode,null)
$$;

create function public.actv_public_community_edition(p_id uuid,p_live_mode boolean default false)
returns jsonb language sql stable strict security definer set search_path='' as $$
  select actv_payments.community_calendar(p_live_mode,p_id)->0
$$;
revoke all on function public.actv_public_community_edition(uuid,boolean) from public;
grant execute on function public.actv_public_community_edition(uuid,boolean) to anon,authenticated;

-- The editor runs under its caller's existing RLS policies. Count and page
-- in one snapshot and only expand linked options for the visible page.
create function public.actv_community_editor_page(p_query text,p_filter text,p_offset integer)
returns jsonb language sql stable security invoker set search_path='' as $$
  with matches as (
    select id,event_date from public.actv_community_events
    where (p_filter='all' or (p_filter='missing' and flyer_path is null)
      or (p_filter='attached' and flyer_path is not null))
      and length(p_query)<=180
      and position(lower(p_query) in lower(name||' '||coalesce(organizer,'')||' '||to_char(event_date,'YYYY-MM-DD')))>0
  ), page as (
    select id,row_number() over (order by
      case when event_date >= (now() at time zone 'America/Matamoros')::date then event_date end asc nulls last,
      event_date desc,id) ord from matches
  )
  select jsonb_build_object('total',(select count(*) from matches),'rows',
    coalesce(jsonb_agg(to_jsonb(e)||jsonb_build_object('registration_options',(
      select coalesce(jsonb_agg(jsonb_build_object('event_id',o.event_id,'position',o.position)
        order by o.position),'[]'::jsonb)
      from public.actv_community_event_registration_options o where o.community_event_id=e.id
    )) order by page.ord),'[]'::jsonb))
  from page join public.actv_community_events e using(id)
  where page.ord>p_offset and page.ord<=p_offset::bigint+20
$$;
revoke all on function public.actv_community_editor_page(text,text,integer) from public,anon;
grant execute on function public.actv_community_editor_page(text,text,integer) to authenticated;

-- Only checkout can see unprojected catalog data. Bound one calendar read
-- to six courses and preserve the existing provider and lifecycle checks.
create function public.actv_catalog_batch(p_slugs text[],p_live_mode boolean)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_agg(jsonb_build_object(
    'catalog',public.actv_catalog(null,slug),
    'information',public.actv_public_race_info(slug,p_live_mode)
  ) order by ord)
  from unnest(p_slugs) with ordinality as requested(slug,ord)
  where cardinality(p_slugs) between 1 and 6 and length(slug) between 1 and 160
$$;
revoke all on function public.actv_catalog_batch(text[],boolean) from public,anon,authenticated;
grant execute on function public.actv_catalog_batch(text[],boolean) to service_role;

commit;
