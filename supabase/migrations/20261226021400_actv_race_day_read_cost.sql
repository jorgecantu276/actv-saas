begin;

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
        a.registration_id is null as unrecorded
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
      'atletas',participant,'attended',attended,'can_mark_attendance',unrecorded and actv_payments.registration_entry_allowed(paged.id)) order by ord) from paged),'[]'::jsonb),
      (select jsonb_build_object('registrations',count(*),'attended',count(*) filter(where attended)) from records)
      into v_total,v_rows,v_stats;
    return jsonb_build_object('rows',v_rows,'total',v_total,'stats',case when p_include_stats then v_stats else null end,'can_sell',false,
      'can_record',coalesce(actv_payments.lifecycle(p_event_id)->>'phase','active')<>'cancelled' and (select fecha <= (now() at time zone 'America/Matamoros')::date from public.eventos where id=p_event_id));
  end if;
  -- Compute the ordinary captured path with joins. Keep all exceptions
  -- on the same authoritative eligibility path used during actual handover.
  with records as (
    select r.*,s.effective->'participant' as participant,s.effective->'event' as snapshot_event,coalesce(a.present,false) as attended,case
        when i.id is null or o.id is null then actv_payments.registration_entry_allowed(r.id)
        when c.order_id is null then false
        when o.mercadopago_disputed or o.mercadopago_refunded<>0
          or exists(select from actv_payments.participant_refund_requests rr where rr.order_id=i.order_id)
          or exists(select from actv_payments.adjustments adj where
            (adj.account_id,adj.live_mode,adj.payment_id)=(c.account_id,c.live_mode,c.provider_payment_id))
          then actv_payments.registration_entry_allowed(r.id)
        else nullif(btrim(r.folio_asignado),'') is not null
          and not exists(select from actv_payments.event_lifecycle l where l.event_id=p_event_id and l.phase='cancelled')
      end as entry_allowed,
      s.revision,s.provenance from public.inscripciones r
    join actv_payments.registration_snapshots s on s.registration_id=r.id
    left join actv_payments.items i on i.id=r.actv_order_item_id
    left join actv_payments.orders o on o.id=i.order_id
    left join actv_payments.captures c on c.order_id=i.order_id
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

create or replace function actv_payments.payment_health(p_live_mode boolean)
returns jsonb
language sql stable
set search_path=''
as $$
  with pending_events as (
    select e.event_id,e.account_id,e.type,e.object_id,e.order_id,
           e.received_at,e.retry_after,e.attempts,e.failure_code
    from actv_payments.provider_events e
    where e.live_mode=p_live_mode and e.processed_at is null
  ), folio_gaps as (
    select c.order_id,c.account_id,c.charge_id,c.provider_payment_id,
           c.captured_at,c.amount,c.currency,o.event_id,o.channel,o.state,o.item_count,
           coalesce((actv_payments.financial_order_state(c.order_id)->>'refunded')::bigint,0) as refunded_minor
    from actv_payments.captures c
    join actv_payments.orders o on o.id=c.order_id
    where c.live_mode=p_live_mode
      and (
        -- Retain the existing whole-order signal for holds and fully refunded orders.
        not exists (
          select from actv_payments.items i join public.inscripciones r on r.actv_order_item_id=i.id
          where i.order_id=c.order_id and r.actv_eligible is true
        )
        -- With an eligible numbered registration for EVERY item there can
        -- be no missing eligible item, regardless of holds or reversals.
        -- Only candidate gaps require the expensive financial projection.
        or case when exists (
          select from actv_payments.items i
          where i.order_id=c.order_id and not exists (
            select from public.inscripciones r where r.actv_order_item_id=i.id
              and r.actv_eligible is true and r.folio_asignado is not null
          )
        ) then exists (
          select from actv_payments.financial_item_state(c.order_id) expected
          where expected.eligible and not exists (
            select from public.inscripciones r
            where r.actv_order_item_id=expected.item_id and r.actv_eligible is true
              and r.folio_asignado is not null
          )
        ) else false end
      )
  ), missing_folios as (
    select * from folio_gaps where refunded_minor<amount
  ), refunded_folios as (
    select * from folio_gaps where refunded_minor>=amount
  ), failed_payouts as (
    select s.account_id,s.payout_id,s.amount,s.currency,s.recorded_at
    from actv_payments.settlements s
    where s.live_mode=p_live_mode and s.state='failed'
  ), pending_refunds as (
    select r.id,r.order_id,c.account_id,c.charge_id,r.provider_refund_id,r.requested_at,
           a.state,r.recovery_after,r.recovery_attempts,r.recovery_failure
    from actv_payments.refund_requests r
    join actv_payments.orders o on o.id=r.order_id
    join actv_payments.captures c on c.order_id=o.id
      and (c.account_id,c.live_mode,c.provider_payment_id,c.amount,c.currency)=
        (o.account_id,o.live_mode,o.provider_payment_id,o.amount,o.currency)
    left join actv_payments.adjustments a
      on (a.account_id,a.live_mode,a.reference,a.payment_id,a.amount,a.currency)=
        (c.account_id,c.live_mode,r.provider_refund_id,c.provider_payment_id,c.amount,c.currency)
      and a.kind='refund'
    where o.live_mode=p_live_mode and o.channel in ('online','terminal')
      and c.charge_id is not null and (a.state is null or a.state in ('pending','requires_action'))
    union all
    select r.id,r.order_id,c.account_id,c.charge_id,r.provider_refund_id,r.requested_at,
      r.status,r.recovery_after,r.recovery_attempts,null::text
    from actv_payments.participant_refund_requests r
    join actv_payments.orders o on o.id=r.order_id
    join actv_payments.captures c on c.order_id=o.id
    where o.live_mode=p_live_mode and o.channel<>'cash'
      and r.status in ('requested','pending','requires_action')
    union all
    select d.id,o.id,null,null,d.provider_refund_id,d.requested_at,
      d.status,d.requested_at,0,null
    from actv_payments.mp_duplicate_refunds d
    join actv_payments.mercadopago_attempts a on a.id=d.attempt_id
    join actv_payments.orders o on o.id=a.order_id
    where o.live_mode=p_live_mode and d.status in ('requested','pending')
    union all
    select r.id,r.order_id,null,null,r.provider_refund_id,r.requested_at,
      coalesce(r.provider_status,'requested'),r.recovery_after,r.recovery_attempts,r.recovery_failure
    from actv_payments.refund_requests r join actv_payments.orders o on o.id=r.order_id
    where o.live_mode=p_live_mode and o.payment_provider='mercadopago'
      and coalesce(r.provider_status,'requested') in ('requested','pending','requires_action')
  )
  select jsonb_build_object(
    'live_mode',p_live_mode,
    'observed_at',now(),
    'webhooks',(
      select jsonb_build_object(
        'pending',count(*),
        'due',count(*) filter (where e.retry_after<=now()),
        'overdue',count(*) filter (where e.received_at<now()-interval '5 minutes'),
        'failed',count(*) filter (where e.failure_code is not null),
        'oldest_received_at',min(e.received_at),
        'oldest_age_seconds',floor(extract(epoch from(now()-min(e.received_at))))::bigint,
        'earliest_retry_at',min(e.retry_after),
        'max_attempts',coalesce(max(e.attempts),0),
        'examples',coalesce((
          select jsonb_agg(to_jsonb(sample) order by sample.received_at,sample.event_id,sample.account_id)
          from (
            select * from pending_events pe
            where pe.failure_code is not null or pe.received_at<now()-interval '5 minutes'
            order by pe.received_at,pe.event_id,pe.account_id limit 20
          ) sample
        ),'[]'::jsonb)
      )
      from pending_events e
    ),
    'refund_recovery',(
      select jsonb_build_object(
        'pending',count(*),
        'due',count(*) filter (where r.recovery_after<=now()),
        'failed',count(*) filter (where r.recovery_failure is not null),
        'oldest_requested_at',min(r.requested_at),
        'max_attempts',coalesce(max(r.recovery_attempts),0),
        'examples',coalesce((
          select jsonb_agg(to_jsonb(sample) order by sample.requested_at,sample.id)
          from (select r.*,o.payment_provider from pending_refunds r join actv_payments.orders o on o.id=r.order_id order by r.requested_at,r.id limit 20) sample
        ),'[]'::jsonb)
      )
      from pending_refunds r
    ),
    'counts',jsonb_build_object(
      'captured_without_eligible_folios',(select count(*) from missing_folios),
      'refunded_without_eligible_folios',(select count(*) from refunded_folios),
      'failed_payouts',(select count(*) from failed_payouts),
      'mp_fee_attention',(select count(*) from actv_payments.orders o join actv_payments.captures c on c.order_id=o.id
        where o.live_mode=p_live_mode and o.mercadopago_direct
          and actv_payments.mp_observed_fee(o.id) is distinct from o.application_fee_amount)
    ),
    'captured_without_eligible_folios',coalesce((
      select jsonb_agg(to_jsonb(sample) order by sample.captured_at,sample.order_id)
      from (select * from missing_folios order by captured_at,order_id limit 20) sample
    ),'[]'::jsonb),
    'mp_fee_attention',coalesce((
      select jsonb_agg(to_jsonb(sample) order by sample.captured_at desc,sample.order_id)
      from (select o.id order_id,c.captured_at,c.currency,o.application_fee_amount expected,
        actv_payments.mp_observed_fee(o.id) observed
        from actv_payments.orders o join actv_payments.captures c on c.order_id=o.id
        where o.live_mode=p_live_mode and o.mercadopago_direct
          and actv_payments.mp_observed_fee(o.id) is distinct from o.application_fee_amount
        order by c.captured_at desc,o.id limit 20) sample
    ),'[]'::jsonb),
    'failed_payouts',coalesce((
      select jsonb_agg(to_jsonb(sample) order by sample.recorded_at desc,sample.payout_id,sample.account_id)
      from (select * from failed_payouts order by recorded_at desc,payout_id,account_id limit 20) sample
    ),'[]'::jsonb)
  )
$$;

notify pgrst,'reload schema';
commit;
