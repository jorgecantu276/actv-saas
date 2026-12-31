begin;

-- A registration belongs to a race. No access is inherited from an
-- organizer membership or from the staff member who once created a record.
create index if not exists actv_directory_race_scope on public.inscripciones(atleta_id,evento_id);

create function actv_payments.directory_visible(p_actor uuid,p_athlete uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select from actv_payments.staff s where s.user_id=p_actor and s.active and (
      s.role='manager' or (s.role='cashier' and s.all_events)
      or exists (select from actv_payments.staff_events a where a.user_id=p_actor
        and (not exists(select from public.inscripciones i where i.atleta_id=p_athlete)
          or exists(select from public.inscripciones i where i.atleta_id=p_athlete and i.evento_id=a.event_id)))
    )
  )
$$;
revoke all on function actv_payments.directory_visible(uuid,uuid) from public,anon,authenticated,service_role;

-- Direct table reads and edits are for managers and personal intake drafts
-- only. Once registered, corrections must use the authoritative race record.
create function actv_payments.intake_unregistered(p_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select not exists(select from public.inscripciones where atleta_id=p_id)
$$;
revoke all on function actv_payments.intake_unregistered(uuid) from public,anon,service_role;
grant execute on function actv_payments.intake_unregistered(uuid) to authenticated;
create policy actv_intake_read on public.atletas as restrictive for select to authenticated
  using ((select public.actv_is_payment_manager()) or
    (usuario_id=(select auth.uid()) and actv_payments.intake_unregistered(id)));
create policy actv_intake_edit on public.atletas as restrictive for update to authenticated
  using ((select public.actv_is_payment_manager()) or
    (usuario_id=(select auth.uid()) and actv_payments.intake_unregistered(id)))
  with check ((select public.actv_is_payment_manager()) or
    (usuario_id=(select auth.uid()) and actv_payments.intake_unregistered(id)));

-- Do not expose private profile columns to general directory searches.
create function actv_payments.directory_card(p_row public.atletas)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when actv_payments.is_manager(auth.uid()) or
      (p_row.usuario_id=auth.uid() and actv_payments.intake_unregistered(p_row.id))
    then to_jsonb(p_row)
    else jsonb_build_object('id',p_row.id,'nombre',p_row.nombre,'apellido',p_row.apellido,
      'club',p_row.club,'talla_playera',p_row.talla_playera,
      'telefono','•••• '||right(regexp_replace(p_row.telefono,'[^0-9]','','g'),4))
    end
$$;
revoke all on function actv_payments.directory_card(public.atletas) from public,anon,authenticated,service_role;

-- Apply the same directory scope in sets after the role check. Calling a
-- security-definer function per athlete made a full directory prohibitively slow.
CREATE OR REPLACE FUNCTION public.actv_operations_athletes_page(p_query text DEFAULT ''::text, p_club text DEFAULT ''::text, p_sort text DEFAULT 'nombre_asc'::text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    select a.id,a.nombre,a.apellido,a.created_at from public.atletas a
    where (
      (select exists(select from actv_payments.staff s where s.active and s.user_id=(select auth.uid())
        and (s.role='manager' or (s.role='cashier' and s.all_events))))
      or not exists(select from public.inscripciones i where i.atleta_id=a.id)
      or exists(select from public.inscripciones i join actv_payments.staff_events se on se.event_id=i.evento_id
        where i.atleta_id=a.id and se.user_id=(select auth.uid()))
    ) and (p_club='' or a.club=p_club) and (p_query='' or
      lower(a.nombre||' '||a.apellido||' '||a.telefono||coalesce(' '||a.club,'')) like pattern escape '!'
      or regexp_replace(a.telefono,'[^0-9]','','g')=any(phones))
  ), paged as (
    select id,row_number() over w as ord from filtered
    window w as (order by
      case when p_sort='nombre_asc' then lower(nombre) end asc nulls last,
      case when p_sort='nombre_asc' then lower(apellido) end asc nulls last,
      case when p_sort='nombre_desc' then lower(nombre) end desc nulls last,
      case when p_sort='nombre_desc' then lower(apellido) end desc nulls last,
      case when p_sort='recientes' then created_at end desc nulls last,
      id)
    order by ord offset p_offset limit p_limit
  )
  select jsonb_build_object('total',(select count(*) from filtered),
    'rows',coalesce((select jsonb_agg(actv_payments.directory_card(a) order by p.ord)
      from paged p join public.atletas a on a.id=p.id),'[]'::jsonb)) into v_result;
  return v_result;
end $function$;
CREATE OR REPLACE FUNCTION public.actv_operations_athletes(p_query text DEFAULT ''::text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    where (
      (select exists(select from actv_payments.staff s where s.active and s.user_id=(select auth.uid())
        and (s.role='manager' or (s.role='cashier' and s.all_events))))
      or not exists(select from public.inscripciones i where i.atleta_id=a.id)
      or exists(select from public.inscripciones i join actv_payments.staff_events se on se.event_id=i.evento_id
        where i.atleta_id=a.id and se.user_id=(select auth.uid()))
    ) and (p_query='' or
      lower(a.nombre||' '||a.apellido||' '||a.telefono||coalesce(' '||a.club,'')) like pattern escape '!'
      or regexp_replace(a.telefono,'[^0-9]','','g')=any(phones))
  ), paged as (
    select * from filtered order by apellido,nombre,id offset p_offset limit p_limit
  )
  select jsonb_build_object('total',(select count(*) from filtered),
    'rows',coalesce((select jsonb_agg(actv_payments.directory_card(x::public.atletas) order by x.apellido,x.nombre,x.id) from paged x),'[]'::jsonb))
    into v_result;
  return v_result;
end $function$;
CREATE OR REPLACE FUNCTION public.actv_operations_athlete_duplicate(p_name text, p_surname text, p_phone_last4 text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if actv_payments.role(auth.uid()) is null then raise exception 'Personal requerido' using errcode='42501'; end if;
  if p_name is null or length(p_name) not between 1 and 100 or p_surname is null or length(p_surname) not between 1 and 100
    or p_phone_last4 is null or p_phone_last4 !~ '^[0-9]{4}$' then raise exception 'Datos inválidos' using errcode='22023'; end if;
  return exists(select 1 from public.atletas a where (
      (select exists(select from actv_payments.staff s where s.active and s.user_id=(select auth.uid())
        and (s.role='manager' or (s.role='cashier' and s.all_events))))
      or not exists(select from public.inscripciones i where i.atleta_id=a.id)
      or exists(select from public.inscripciones i join actv_payments.staff_events se on se.event_id=i.evento_id
        where i.atleta_id=a.id and se.user_id=(select auth.uid()))
    ) and
    translate(lower(btrim(nombre)),'áéíóúüñ','aeiouun')=translate(lower(btrim(p_name)),'áéíóúüñ','aeiouun')
    and translate(lower(btrim(apellido)),'áéíóúüñ','aeiouun')=translate(lower(btrim(p_surname)),'áéíóúüñ','aeiouun')
    and right(regexp_replace(telefono,'[^0-9]','','g'),4)=p_phone_last4);
end $function$;
CREATE OR REPLACE FUNCTION public.actv_operations_clubs(p_query text DEFAULT ''::text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 25, p_sort text DEFAULT 'az'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ begin
  if actv_payments.role(auth.uid()) is null then raise insufficient_privilege; end if;
  if p_query is null or length(p_query)>120 or p_offset is null or p_offset not between 0 and 1000000
    or p_limit is null or p_limit not between 1 and 100 or p_sort is null or p_sort not in ('az','za','mayor','menor') then
    raise exception 'Página de clubes inválida' using errcode='22023'; end if;
  return (
    with matches as (
      select c.*,(select count(*) from public.atletas a where a.club_id=c.id and (
      (select exists(select from actv_payments.staff s where s.active and s.user_id=(select auth.uid())
        and (s.role='manager' or (s.role='cashier' and s.all_events))))
      or not exists(select from public.inscripciones i where i.atleta_id=a.id)
      or exists(select from public.inscripciones i join actv_payments.staff_events se on se.event_id=i.evento_id
        where i.atleta_id=a.id and se.user_id=(select auth.uid()))
    )) as total_atletas
      from public.clubes c where position(lower(p_query) in lower(concat_ws(' ',c.nombre,c.responsable1,c.responsable2)))>0
    ), numbered as (
      select m.*,row_number() over(order by
        case when p_sort='az' then lower(btrim(nombre)) end asc,
        case when p_sort='za' then lower(btrim(nombre)) end desc,
        case when p_sort='mayor' then total_atletas end desc,
        case when p_sort='menor' then total_atletas end asc,
        lower(btrim(nombre)),id) as position from matches m
    ) select jsonb_build_object('total',(select count(*) from matches),
      'rows',coalesce((select jsonb_agg(to_jsonb(x)-'position' order by position) from (
        select * from numbered order by position offset p_offset limit p_limit) x),'[]'::jsonb))
  );
end $function$;
CREATE OR REPLACE FUNCTION public.actv_operations_club_members(p_club_id bigint, p_query text DEFAULT ''::text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare club_name text; begin
  if actv_payments.role(auth.uid()) is null then raise insufficient_privilege; end if;
  if p_club_id is null or p_query is null or length(p_query)>120 or p_offset is null or p_offset not between 0 and 1000000
    or p_limit is null or p_limit not between 1 and 100 then raise exception 'Página de integrantes inválida' using errcode='22023'; end if;
  select nombre into club_name from public.clubes where id=p_club_id;
  if not found then raise exception 'Club no disponible' using errcode='P0002'; end if;
  return (with matches as (
    select a.id,a.nombre,a.apellido,actv_payments.directory_card(a)->>'telefono' as telefono,a.club,a.talla_playera,actv_payments.directory_card(a)->>'genero' as genero
    from public.atletas a where a.club_id=p_club_id and (
      (select exists(select from actv_payments.staff s where s.active and s.user_id=(select auth.uid())
        and (s.role='manager' or (s.role='cashier' and s.all_events))))
      or not exists(select from public.inscripciones i where i.atleta_id=a.id)
      or exists(select from public.inscripciones i join actv_payments.staff_events se on se.event_id=i.evento_id
        where i.atleta_id=a.id and se.user_id=(select auth.uid()))
    )
      and position(lower(p_query) in lower(concat_ws(' ',a.nombre,a.apellido,a.telefono)))>0
  ) select jsonb_build_object('club',jsonb_build_object('id',p_club_id,'nombre',club_name),'total',(select count(*) from matches),
    'rows',coalesce((select jsonb_agg(to_jsonb(x) order by lower(x.nombre),lower(x.apellido),x.id) from (
      select * from matches order by lower(nombre),lower(apellido),id offset p_offset limit p_limit) x),'[]'::jsonb)));
end $function$;
CREATE OR REPLACE FUNCTION actv_payments.snapshot_item_acceptance()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare o actv_payments.orders; a public.atletas; raw jsonb; participant jsonb; policy jsonb; consent jsonb; required text[]; begin
  select * into strict o from actv_payments.orders where id=new.order_id;
  raw:=o.original_items->(new.number-1);
  if o.channel='online' then participant:=raw;
  else
    if not actv_payments.directory_visible(o.operator,new.athlete_id) then
      raise exception 'La ficha requiere revisión de administración' using errcode='42501';
    end if;
    select * into strict a from public.atletas where id=new.athlete_id for share;
    participant:=to_jsonb(a);
  end if;
  policy:=o.acceptance_context->'policy';
  select array_agg(value) into required from jsonb_array_elements_text(policy->'required_fields');
  perform actv_payments.validate_registration_participant(participant,required);
  participant:=actv_payments.registration_participant(participant);
  consent:=coalesce(raw->'consent','{}'::jsonb);
  if jsonb_typeof(consent) is distinct from 'object' then raise exception 'Consentimiento inválido' using errcode='22023'; end if;
  if ((policy->>'notice_version' is not null or policy->>'waiver_version' is not null)
      and consent->'policy_revision' is distinct from policy->'revision')
    or (policy->>'notice_version' is not null and (consent->>'notice_version' is distinct from policy->>'notice_version' or consent->'notice_accepted' is distinct from 'true'::jsonb))
    or (policy->>'waiver_version' is not null and (consent->>'waiver_version' is distinct from policy->>'waiver_version' or consent->'waiver_accepted' is distinct from 'true'::jsonb)) then
    raise exception 'Confirma los documentos vigentes para cada participante' using errcode='22023'; end if;
  consent:=jsonb_build_object('status',case when policy->>'notice_version' is null and policy->>'waiver_version' is null then 'unknown' else 'accepted' end,
    'notice_version',policy->'notice_version','notice_text',policy->'notice_text',
    'notice_accepted',case when policy->>'notice_version' is not null then true end,
    'waiver_version',policy->'waiver_version','waiver_text',policy->'waiver_text',
    'waiver_accepted',case when policy->>'waiver_version' is not null then true end,
    'recorded_at',o.acceptance_context->'accepted_at','actor',o.operator,'channel',o.channel);
  new.participant:=participant;
  new.accepted_snapshot:=jsonb_build_object('participant',participant,
    'package',jsonb_build_object('number',(raw->>'package')::integer,'name',new.name,'amount_minor',new.amount),
    'event',o.acceptance_context->'event','consent',consent,'accepted_at',o.acceptance_context->'accepted_at',
    'channel',o.channel,'policy_revision',policy->'revision','required_fields',policy->'required_fields');
  return new;
end $function$;
CREATE OR REPLACE FUNCTION actv_payments.operations_export_snapshot(p_kind text, p_query text DEFAULT ''::text, p_sort text DEFAULT NULL::text, p_club text DEFAULT ''::text, p_event_id uuid DEFAULT NULL::uuid, p_filter text DEFAULT 'all'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_page jsonb;
  v_rows jsonb:='[]'::jsonb;
  v_total bigint;
  v_offset integer:=0;
  v_limit constant integer:=100;
begin
  if actv_payments.role(auth.uid()) is null then raise insufficient_privilege; end if;
  if p_kind is null or p_kind not in ('athletes','clubs','roster') then
    raise exception 'Tipo de exportación inválido' using errcode='22023'; end if;
  -- Event staff still have normal assigned-event directory search. Exporting
  -- the entire central athlete/club directory requires ACTV administration.
  if p_kind in ('athletes','clubs') and not actv_payments.is_manager(auth.uid()) then
    raise insufficient_privilege; end if;
  if p_kind='roster' and (not actv_payments.is_manager(auth.uid()) or p_event_id is null or actv_payments.can_sell(auth.uid(),p_event_id) is distinct from true) then
    raise insufficient_privilege; end if;

  loop
    case p_kind
      when 'athletes' then v_page:=public.actv_operations_athletes_page(p_query,p_club,coalesce(p_sort,'nombre_asc'),v_offset,v_limit);
      when 'clubs' then v_page:=public.actv_operations_clubs(p_query,v_offset,v_limit,coalesce(p_sort,'az'));
      when 'roster' then v_page:=public.actv_operations_roster(p_event_id,p_query,v_offset,v_limit,p_filter,coalesce(p_sort,'folio_asc'));
    end case;
    v_total:=coalesce(v_total,(v_page->>'total')::bigint);
    if v_total is null or v_total<0 or (v_page->>'total')::bigint is distinct from v_total
      or jsonb_typeof(v_page->'rows') is distinct from 'array'
      or jsonb_array_length(v_page->'rows')<>least(v_limit,v_total-v_offset) then
      raise exception 'No se confirmó el contenido de la exportación.'; end if;
    if p_kind='roster' and (v_page->>'can_sell')::boolean is distinct from true then
      raise insufficient_privilege; end if;
    v_rows:=v_rows||(v_page->'rows');
    exit when v_offset+v_limit>=v_total;
    v_offset:=v_offset+v_limit;
  end loop;

  if (select count(distinct value->>'id') from jsonb_array_elements(v_rows) as entry(value))<>v_total then
    raise exception 'No se confirmó la identidad de todos los registros de la exportación.'; end if;
  return jsonb_build_object('total',v_total,'rows',v_rows);
end $function$;

-- Global administrative changes remain exclusive. Pausing or resuming
-- a single event shares the global barrier and takes its own event lock.
CREATE OR REPLACE FUNCTION public.actv_transition_event(p_event_id uuid, p_expected_revision integer, p_request_id uuid, p_action text, p_reason text, p_public_message text, p_new_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare old_state jsonb; new_state jsonb; requested jsonb; prior actv_payments.event_lifecycle_audit;
begin
 if p_action in ('pause','resume') then
   perform pg_advisory_xact_lock_shared(20261126,12100);
 else
   perform pg_advisory_xact_lock(20261126,12100);
 end if;
 if not actv_payments.is_manager(auth.uid()) then raise insufficient_privilege; end if;
 if p_request_id is null or p_expected_revision is null or p_action is null or p_action not in ('pause','resume','postpone','confirm_date','cancel')
 or p_reason is null or length(btrim(p_reason)) not between 10 and 500
 or p_public_message is null or length(p_public_message)>1000 then raise exception 'Revisa la transición y el motivo' using errcode='22023'; end if;
 requested:=jsonb_build_object('revision',p_expected_revision,'action',p_action,'reason',btrim(p_reason),'message',p_public_message,'date',p_new_date);
 perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,13100));
 select * into prior from actv_payments.event_lifecycle_audit where request_id=p_request_id;
 if found then
  if (prior.event_id,prior.actor,prior.requested) is distinct from (p_event_id,auth.uid(),requested) then
   raise exception 'Solicitud diferente' using errcode='23514'; end if;
  return prior.after_state;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_event_id::text,12600));
 perform from public.eventos where id=p_event_id for update;
 if not found then raise exception 'Evento no disponible' using errcode='22023'; end if;
 old_state:=actv_payments.lifecycle(p_event_id);
 if (old_state->>'revision')::integer<>p_expected_revision or old_state->>'phase'='cancelled' then
  raise exception 'Actualiza el evento; una cancelación es definitiva' using errcode='23514'; end if;
 if p_action='resume' and old_state->>'phase'='postponed' then
  raise exception 'Confirma la nueva fecha antes de reanudar las ventas' using errcode='23514';
 end if;
 if p_action='confirm_date' and (old_state->>'phase'<>'postponed'
   or (old_state->>'operational_date')::date<(now() at time zone 'America/Matamoros')::date) then
  raise exception 'Solo se puede confirmar una fecha futura de una carrera aplazada' using errcode='23514';
 end if;
 if p_action='postpone' then
  if p_new_date is null or p_new_date<(now() at time zone 'America/Matamoros')::date or p_new_date>(now() at time zone 'America/Matamoros')::date+3650 then
   raise exception 'Nueva fecha inválida' using errcode='22023'; end if;
  update public.eventos set fecha=p_new_date where id=p_event_id;
 elsif p_new_date is not null then raise exception 'Fecha solo para aplazamiento' using errcode='22023'; end if;
 insert into actv_payments.event_lifecycle(event_id,phase,sales_paused,revision,public_message)
 values(p_event_id,case when p_action='cancel' then 'cancelled' when p_action='postpone' then 'postponed' when p_action='confirm_date' then 'scheduled' else old_state->>'phase' end,
 p_action not in ('resume','confirm_date'),p_expected_revision+1,p_public_message)
 on conflict(event_id) do update set phase=excluded.phase,sales_paused=excluded.sales_paused,
 revision=excluded.revision,public_message=excluded.public_message,changed_at=now();
 new_state:=actv_payments.lifecycle(p_event_id);
 insert into actv_payments.event_lifecycle_audit values(p_request_id,p_event_id,auth.uid(),p_action,btrim(p_reason),requested,old_state,new_state,now());
 return new_state;
end $function$;
CREATE OR REPLACE FUNCTION public.actv_prepare_cash_tender(p_order_id uuid, p_shift_id uuid, p_received bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o actv_payments.orders; s actv_payments.shifts; t actv_payments.cash_tender_intents;
begin
 perform pg_advisory_xact_lock_shared(20261126,12100);
 perform pg_advisory_xact_lock_shared(hashtextextended((select event_id from actv_payments.orders where id=p_order_id)::text,12600));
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
end $function$;
CREATE OR REPLACE FUNCTION public.actv_confirm_cash(p_order_id uuid, p_shift_id uuid, p_received bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o actv_payments.orders; s actv_payments.shifts; c actv_payments.captures; t actv_payments.cash_tender_intents;
begin
 perform pg_advisory_xact_lock_shared(20261126,12100);
 perform pg_advisory_xact_lock_shared(hashtextextended((select event_id from actv_payments.orders where id=p_order_id)::text,12600));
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
end $function$;
CREATE OR REPLACE FUNCTION public.actv_kit_evidence(p_operator uuid, p_registration uuid, p_request uuid, p_action text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'actv_payments'
AS $function$
declare r public.inscripciones; e actv_payments.kit_evidence; path text; begin
  if p_action in ('reserve','finalize') then
    perform pg_advisory_xact_lock_shared(20261126,12100);
 perform pg_advisory_xact_lock_shared(hashtextextended((select evento_id from public.inscripciones where id=p_registration)::text,12600));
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
end $function$;
CREATE OR REPLACE FUNCTION actv_payments.shift_json(p_shift uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('id',s.id,'opened_at',s.opened_at,'closed_at',s.closed_at,'opening',s.opening,
 'by_race',coalesce((select jsonb_agg(t order by t.name,t.event_id) from (
    select o.event_id,o.organizer_id,e.nombre_carrera as name,e.fecha as date,e.distancia as distance,
      sum(v.received) as received,sum(v.refunded) as refunded,sum(v.received-v.refunded) as net
    from (
      select c.order_id,c.amount as received,0::bigint as refunded from actv_payments.captures c where c.shift_id=s.id
      union all
      select p.order_id,0::bigint,m.amount from actv_payments.cash_refund_movements m
        join actv_payments.participant_refund_requests p on p.id=m.request_id where m.shift_id=s.id
    ) v join actv_payments.orders o on o.id=v.order_id join public.eventos e on e.id=o.event_id
    where actv_payments.can_sell(auth.uid(),o.event_id)
    group by o.event_id,o.organizer_id,e.nombre_carrera,e.fecha,e.distancia
  ) t),'[]'::jsonb),'cash_refunds',r.total,'refund_movements',r.movements,
 'expected',coalesce(s.expected,s.opening+(select coalesce(sum(amount),0) from actv_payments.captures where shift_id=s.id)-r.total),
 'counted',s.counted,'variance',s.counted-s.expected,'state',case when s.closed_at is null then 'open' else 'closed' end,
 'deposit_amount',s.deposit_amount,'deposit_reference',s.deposit_reference,'deposit_expected',s.counted-s.opening,
 'deposit_variance',s.deposit_amount-(s.counted-s.opening)) from actv_payments.shifts s
 cross join lateral(select coalesce(sum(amount),0) total,coalesce(jsonb_agg(to_jsonb(m)),'[]'::jsonb) movements
 from actv_payments.cash_refund_movements m where shift_id=s.id) r where s.id=p_shift
$function$;

-- No automatic activation or retrospective fee changes. Bind the review
-- to the current Stripe destination and invalidate it on environment change.
alter table actv_payments.events add column commission_review_id uuid,
  add column commission_account_id text;

create function actv_payments.check_commission_publication() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and (old.live_mode,old.organizer_id) is distinct from (new.live_mode,new.organizer_id) then
   new.commission_review_id:=null;
   new.commission_account_id:=null;
   new.live_commission_enabled:=false;
 end if;
 if new.live_mode and (new.online_enabled or new.reader_id is not null) and
    (tg_op='UPDATE' and (not old.live_mode or (new.online_enabled and not old.online_enabled)
      or new.reader_id is distinct from old.reader_id or new.organizer_id is distinct from old.organizer_id))
    and (new.commission_review_id is null or not exists(select from actv_payments.accounts a
      where a.organizer_id=new.organizer_id and a.live_mode and a.ready and a.account_id=new.commission_account_id)) then
    raise exception 'Guarda el borrador y confirma cuenta y comisión antes de habilitar cobros reales' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function actv_payments.check_commission_publication() from public,anon,authenticated,service_role;
create trigger actv_commission_publication before update of live_mode,organizer_id,online_enabled,reader_id on actv_payments.events
  for each row execute function actv_payments.check_commission_publication();

-- An upsert on a configured event must use the existing review. Check actual
-- inserts AFTER the upsert resolves the conflict.
create function actv_payments.guard_new_race() returns trigger
language plpgsql set search_path='' as $$
begin
 if new.live_mode and (new.online_enabled or new.reader_id is not null) then
   raise exception 'Guarda primero la carrera real sin ventas ni terminal y confirma la comisión' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function actv_payments.guard_new_race() from public,anon,authenticated,service_role;
create trigger actv_new_race_review after insert on actv_payments.events for each row execute function actv_payments.guard_new_race();
CREATE OR REPLACE FUNCTION actv_payments.race_edit_revision(p_event_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select md5(jsonb_build_object(
    'name',e.nombre_carrera,'date',e.fecha,'distance',e.distancia,'capacity',e.cupo_maximo,
    'price',e.precio_1,'package',e.nombre_precio_1,'price2',e.precio_2,'package2',e.nombre_precio_2,
    'description',e.descripcion,'image',to_jsonb(e)->>'imagen_evento',
    'configuration',jsonb_build_object('commission',c.commission_review_id,'fee',c.live_commission_enabled,
      'destination',(select account_id from actv_payments.accounts a where a.organizer_id=c.organizer_id and a.live_mode=c.live_mode and a.ready),
      'owner',c.organizer_id,'mode',c.live_mode,
      'stripe_enabled',c.online_enabled,'mp_enabled',c.mercadopago_enabled,
      'slug',c.slug,'reader',c.reader_id,'relay_size',c.online_relay_size)
  )::text)
  from public.eventos e left join actv_payments.events c on c.event_id=e.id
  where e.id=p_event_id
$function$;
CREATE OR REPLACE FUNCTION public.actv_operations_event(p_event_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_value jsonb;
begin
  if not actv_payments.can_operate_event(auth.uid(),p_event_id) then raise exception 'Evento no asignado' using errcode='42501'; end if;
  select to_jsonb(e)||jsonb_build_object('can_sell',actv_payments.can_sell(auth.uid(),e.id),
    'can_publish',coalesce(actv_payments.can_manage(auth.uid(),c.organizer_id),false),
    'can_manage',actv_payments.is_manager(auth.uid()) or exists(select 1 from actv_payments.members where organizer_id=c.organizer_id and user_id=auth.uid()),
    'can_edit_logistics',actv_payments.can_edit_race_logistics(auth.uid(),e.id),
    'public_details',actv_payments.race_logistics_display(e.id),
    'commission_reviewed',coalesce(c.commission_review_id is not null and a.ready and a.account_id=c.commission_account_id,false),
    'fee_enabled',case when actv_payments.can_manage(auth.uid(),c.organizer_id) then c.live_commission_enabled end,
    'destination_tail',case when actv_payments.is_manager(auth.uid()) and a.ready then right(a.account_id,6) end,
    'live_mode',coalesce(c.live_mode,false),'online_enabled',coalesce(c.online_enabled,false),'slug',c.slug,
    'reader_id',case when actv_payments.is_manager(auth.uid()) then c.reader_id end,
    'ready',case when actv_payments.can_manage(auth.uid(),c.organizer_id) then coalesce(a.ready,false) else false end,
    'edit_revision',case when actv_payments.is_manager(auth.uid()) or exists(
      select 1 from actv_payments.members where organizer_id=c.organizer_id and user_id=auth.uid())
      then actv_payments.race_edit_revision(e.id) end)
  into v_value from public.eventos e left join actv_payments.events c on c.event_id=e.id
    left join actv_payments.accounts a on a.organizer_id=c.organizer_id and a.live_mode=c.live_mode where e.id=p_event_id;
  return v_value;
end $function$;

create function public.actv_review_commission(p_event_id uuid,p_expected_revision text,p_enabled boolean,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare cfg actv_payments.events; account text; decision uuid:=gen_random_uuid();
begin
 perform pg_advisory_xact_lock_shared(20261126,12100);
 if not actv_payments.is_manager(auth.uid()) then raise insufficient_privilege; end if;
 if p_enabled is null or length(btrim(coalesce(p_reason,''))) not between 10 and 300 then
   raise exception 'Indica decisión y motivo de 10 a 300 caracteres' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_event_id::text,12600));
 perform from public.eventos where id=p_event_id for update;
 select * into strict cfg from actv_payments.events where event_id=p_event_id for update;
 if not cfg.live_mode or cfg.online_enabled or cfg.reader_id is not null then
   raise exception 'Se requiere una carrera real sin ventas en línea ni terminal habilitada' using errcode='23514';
 end if;
 select a.account_id into account from actv_payments.accounts a
   where a.organizer_id=cfg.organizer_id and a.live_mode and a.ready for share;
 if account is null then raise exception 'Primero verifica la cuenta de cobro del organizador' using errcode='23514'; end if;
 if p_expected_revision is null or p_expected_revision is distinct from actv_payments.race_edit_revision(p_event_id) then
   raise exception 'La carrera o la cuenta cambió. Recarga antes de confirmar.' using errcode='PT409';
 end if;
 update actv_payments.events set live_commission_enabled=p_enabled,commission_review_id=decision,
   commission_account_id=account where event_id=p_event_id;
 insert into actv_payments.event_operation_audit(event_id,actor,before_state,after_state)
 values(p_event_id,auth.uid(),jsonb_build_object('review',cfg.commission_review_id,'enabled',cfg.live_commission_enabled),
   jsonb_build_object('review',decision,'enabled',p_enabled,'reason',btrim(p_reason),
    'organizer',cfg.organizer_id,'destination',account,'amount_minor',case when p_enabled then 1500 else 0 end));
 return public.actv_operations_event(p_event_id);
end $$;
revoke all on function public.actv_review_commission(uuid,text,boolean,text) from public,anon,service_role;
grant execute on function public.actv_review_commission(uuid,text,boolean,text) to authenticated;
CREATE OR REPLACE FUNCTION actv_payments.snapshot_application_fee()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.live_mode and new.channel in ('online','terminal') then
    if new.payment_provider is distinct from 'stripe' then
      raise exception 'Proveedor no habilitado para cobros reales' using errcode='23514';
    end if;
    if not exists(select from actv_payments.events c where c.event_id=new.event_id and c.live_mode
      and c.commission_review_id is not null and c.commission_account_id=new.account_id and c.organizer_id=new.organizer_id)
    then raise exception 'Confirma cuenta y comisión antes de cobrar' using errcode='23514'; end if;
  end if;
  new.application_fee_amount := 0;
  if new.channel in ('online','terminal') then
    select new.item_count * case
      when new.live_mode and live_commission_enabled then 1500
      when not new.live_mode then sandbox_fee_per_folio
      else 0
    end into new.application_fee_amount
    from actv_payments.events where event_id = new.event_id;
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.actv_operations_context()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is null then raise insufficient_privilege; end if;
  return jsonb_build_object('user_id',auth.uid(),'staff',actv_payments.role(auth.uid()) is not null,
    'manager',actv_payments.is_manager(auth.uid()),'organizer',exists(select 1 from actv_payments.members where user_id=auth.uid()),
    'can_create_event',actv_payments.is_manager(auth.uid()) or exists(select 1 from actv_payments.members where user_id=auth.uid()),
    'assignment_required',exists(select from actv_payments.staff s where s.user_id=auth.uid() and s.active and s.role in ('cashier','moderator') and not (s.role='cashier' and s.all_events) and not exists(select from actv_payments.staff_events a where a.user_id=s.user_id)),
    -- Revision only, never a permission. Include assignment changes even if the role is unchanged.
    'access_revision',md5(jsonb_build_array(
      (select jsonb_agg(jsonb_build_array(event_id,issue_kit) order by event_id)
        from actv_payments.staff_events where user_id=auth.uid()),
      (select jsonb_agg(jsonb_build_array(organizer_id,payment_admin) order by organizer_id)
        from actv_payments.members where user_id=auth.uid()))::text),
    'staff_label',(select case when s.role='manager' then 'Administrador' when s.role='moderator' then 'Moderador'
      when s.role='cashier' and s.all_events then 'PDV ACTV' when s.role='cashier' then 'Cajero' end
      from actv_payments.staff s where s.user_id=auth.uid() and s.active));
end $function$;

-- Return occupancy in the same snapshot and round trip as the assigned race list.
CREATE OR REPLACE FUNCTION public.actv_operations_events(p_query text DEFAULT ''::text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare today date := (now() at time zone 'America/Matamoros')::date;
begin
  if auth.uid() is null then raise exception 'Inicia sesión' using errcode='42501'; end if;
  if p_offset is null or p_offset<0 or p_offset>1000000 or p_limit is null or p_limit not between 1 and 100
    or p_query is null or length(p_query)>120 then raise exception 'Página inválida' using errcode='22023'; end if;

  return (
    with assigned as materialized (
      select e.id,e.fecha, count(*) over(partition by e.fecha) as date_count
      from public.eventos e
      where actv_payments.can_operate_event(auth.uid(),e.id)
        and position(lower(p_query) in lower(e.nombre_carrera))>0
    ),
    paged as (
      select * from assigned
      order by case when fecha>=today then 0 when fecha<today then 1 else 2 end,
        case when fecha>=today then fecha end asc,
        case when fecha<today then fecha end desc, id
      offset p_offset limit p_limit
    ),
    rows as (
      select p.id,p.fecha,to_jsonb(e)||jsonb_build_object(
        'can_sell',actv_payments.can_sell(auth.uid(),e.id),
        'capacity',case when e.fecha>=today and actv_payments.can_sell(auth.uid(),e.id) then
          jsonb_build_object('registered',(select count(*) from public.inscripciones i where i.evento_id=e.id),
            'reserved',(select coalesce(sum(o.item_count),0) from actv_payments.orders o
              where o.event_id=e.id and o.state='pending' and o.expires_at>now())) end,
        'can_manage',actv_payments.is_manager(auth.uid()) or exists(
          select 1 from actv_payments.events c join actv_payments.members m on m.organizer_id=c.organizer_id
          where c.event_id=e.id and m.user_id=auth.uid()),
        'can_edit_logistics',actv_payments.can_edit_race_logistics(auth.uid(),e.id),
        'live_mode',coalesce(c.live_mode,false),'online_enabled',coalesce(c.online_enabled,false),'slug',c.slug,
        'ready',coalesce(a.ready,false),'same_date_count',p.date_count) as value
      from paged p join public.eventos e on e.id=p.id
      left join actv_payments.events c on c.event_id=e.id
      left join actv_payments.accounts a on a.organizer_id=c.organizer_id and a.live_mode=c.live_mode
    )
    select jsonb_build_object(
      'total',(select count(*) from assigned),
      'upcoming',(select count(*) from assigned where fecha>=today),
      'rows',coalesce((select jsonb_agg(value order by
        case when fecha>=today then 0 when fecha<today then 1 else 2 end,
        case when fecha>=today then fecha end asc,
        case when fecha<today then fecha end desc, id) from rows),'[]'::jsonb))
  );
end $function$;

commit;
