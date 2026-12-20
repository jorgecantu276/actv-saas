begin;

-- An active scoped role has no directory authority until an event is assigned.
-- Manager and the explicit ACTV-wide cashier role retain global access.
create or replace function actv_payments.role(p_user uuid) returns text
language sql stable set search_path='' as $$
  select s.role from actv_payments.staff s where s.user_id=p_user and s.active and
    (s.role='manager' or (s.role='cashier' and s.all_events) or exists(
      select from actv_payments.staff_events a where a.user_id=s.user_id))
$$;

-- Race leads can edit only logistics for assigned races. The full event and
-- provider writers retain their existing manager/organizer authorization.
create function actv_payments.can_edit_race_logistics(p_user uuid,p_event_id uuid) returns boolean
language sql stable set search_path='' as $$
  select p_user is not null and exists(select from public.eventos where id=p_event_id) and (
    actv_payments.is_manager(p_user) or exists(select from actv_payments.events e join actv_payments.members m
      on m.organizer_id=e.organizer_id where e.event_id=p_event_id and m.user_id=p_user) or
    (actv_payments.role(p_user)='moderator' and exists(select from actv_payments.staff_events
      where user_id=p_user and event_id=p_event_id)))
$$;

-- Retained event rows might not have an online-payment configuration yet.
create function actv_payments.race_logistics_display(p_event_id uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('venue',r.venue,'start_time',left(r.start_time::text,5),'pickup_details',r.pickup_details)
  from public.eventos e left join actv_payments.race_logistics r on r.event_id=e.id where e.id=p_event_id
$$;
revoke all on function actv_payments.can_edit_race_logistics(uuid,uuid), actv_payments.race_logistics_display(uuid) from public,anon,authenticated;

create or replace function public.actv_operations_context() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null then raise exception 'Inicia sesión' using errcode='42501'; end if;
  return jsonb_build_object('user_id',auth.uid(),'staff',actv_payments.role(auth.uid()) is not null,
    'manager',actv_payments.is_manager(auth.uid()),'organizer',exists(select 1 from actv_payments.members where user_id=auth.uid()),
    'can_create_event',actv_payments.is_manager(auth.uid()) or exists(select 1 from actv_payments.members where user_id=auth.uid()),
    'assignment_required',exists(select from actv_payments.staff s where s.user_id=auth.uid() and s.active and s.role in ('cashier','moderator') and not (s.role='cashier' and s.all_events) and not exists(select from actv_payments.staff_events a where a.user_id=s.user_id)),
    'staff_label',(select rol from public.perfiles where id=auth.uid()));
end $$;

create or replace function public.actv_operations_event(p_event_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_value jsonb;
begin
  if not actv_payments.can_operate_event(auth.uid(),p_event_id) then raise exception 'Evento no asignado' using errcode='42501'; end if;
  select to_jsonb(e)||jsonb_build_object('can_sell',actv_payments.can_sell(auth.uid(),e.id),
    'can_manage',actv_payments.is_manager(auth.uid()) or exists(select 1 from actv_payments.members where organizer_id=c.organizer_id and user_id=auth.uid()),
    'can_edit_logistics',actv_payments.can_edit_race_logistics(auth.uid(),e.id),
    'public_details',actv_payments.race_logistics_display(e.id),
    'live_mode',coalesce(c.live_mode,false),'online_enabled',coalesce(c.online_enabled,false),'slug',c.slug,
    'reader_id',c.reader_id,'ready',coalesce(a.ready,false))
  into v_value from public.eventos e left join actv_payments.events c on c.event_id=e.id
    left join actv_payments.accounts a on a.organizer_id=c.organizer_id and a.live_mode=c.live_mode where e.id=p_event_id;
  return v_value;
end $$;

create or replace function public.actv_operations_events(p_query text default '',p_offset integer default 0,p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null then raise exception 'Inicia sesión' using errcode='42501'; end if;
  if p_offset is null or p_offset<0 or p_offset>1000000 or p_limit is null or p_limit not between 1 and 100
    or p_query is null or length(p_query)>120 then raise exception 'Página inválida' using errcode='22023'; end if;
  return jsonb_build_object('total',(select count(*) from public.eventos e where actv_payments.can_operate_event(auth.uid(),e.id)
      and position(lower(p_query) in lower(e.nombre_carrera))>0),
    'rows',coalesce((select jsonb_agg(x.value order by x.fecha desc,x.id) from (
      select e.id,e.fecha,to_jsonb(e)||jsonb_build_object('can_sell',actv_payments.can_sell(auth.uid(),e.id),
        'can_manage',actv_payments.is_manager(auth.uid()) or exists(select 1 from actv_payments.events c
          join actv_payments.members m on m.organizer_id=c.organizer_id where c.event_id=e.id and m.user_id=auth.uid()),
        'can_edit_logistics',actv_payments.can_edit_race_logistics(auth.uid(),e.id),
        'live_mode',coalesce(c.live_mode,false),'online_enabled',coalesce(c.online_enabled,false),'slug',c.slug,
        'ready',coalesce(a.ready,false)) as value
      from public.eventos e left join actv_payments.events c on c.event_id=e.id
      left join actv_payments.accounts a on a.organizer_id=c.organizer_id and a.live_mode=c.live_mode
      where actv_payments.can_operate_event(auth.uid(),e.id) and position(lower(p_query) in lower(e.nombre_carrera))>0
      order by e.fecha desc,e.id offset p_offset limit p_limit) x),'[]'::jsonb));
end $$;

create or replace function public.actv_save_race_logistics(p_event_id uuid,p_venue text,p_start_time text,p_pickup_details text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare venue text:=nullif(btrim(p_venue),''); local_start text:=nullif(btrim(p_start_time),''); pickup text:=nullif(btrim(p_pickup_details),'');
  before_data jsonb; after_data jsonb;
begin
  -- Serialize access revocation and concurrent event/logistics edits.
  perform pg_advisory_xact_lock(20261126,12100);
  if not coalesce(actv_payments.can_edit_race_logistics(auth.uid(),p_event_id),false) then raise insufficient_privilege; end if;
  if length(venue)>180 or length(pickup)>500 or local_start !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'Revisa el lugar, la hora y la entrega de kits' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_event_id::text,12600));
  before_data:=actv_payments.race_logistics_display(p_event_id);
  insert into actv_payments.race_logistics(event_id,venue,start_time,pickup_details)
    values(p_event_id,venue,local_start::time,pickup) on conflict(event_id) do update set
    venue=excluded.venue,start_time=excluded.start_time,pickup_details=excluded.pickup_details;
  after_data:=actv_payments.race_logistics_display(p_event_id);
  if before_data is distinct from after_data then
    insert into actv_payments.event_operation_audit(event_id,actor,before_state,after_state)
      values(p_event_id,auth.uid(),jsonb_build_object('logistics',before_data),jsonb_build_object('logistics',after_data));
  end if;
  return coalesce(actv_payments.race_information(p_event_id),after_data);
end $$;
notify pgrst,'reload schema';
commit;
