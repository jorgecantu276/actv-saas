begin;

-- A previously resumed postponed race could appear open to some writers.
-- Close those inconsistent records and advance the revision so an old
-- operator screen cannot reopen sales without confirming the date.
update actv_payments.event_lifecycle
set sales_paused=true,revision=revision+1,changed_at=clock_timestamp()
where phase<>'scheduled' and not sales_paused;
alter table actv_payments.event_lifecycle add constraint actv_lifecycle_non_scheduled_paused
check(phase='scheduled' or sales_paused);

create or replace function public.actv_transition_event(p_event_id uuid,p_expected_revision integer,p_request_id uuid,
 p_action text,p_reason text,p_public_message text,p_new_date date default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare old_state jsonb; new_state jsonb; requested jsonb; prior actv_payments.event_lifecycle_audit;
begin
 perform pg_advisory_xact_lock(20261126,12100);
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
end $$;

notify pgrst,'reload schema';
commit;
