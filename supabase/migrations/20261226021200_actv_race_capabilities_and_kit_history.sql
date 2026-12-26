begin;

create or replace function actv_payments.write_race(p_event_id uuid,p_values jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare e public.eventos; c actv_payments.events; v_org uuid; v_org_name text; v_mode boolean; v_sold boolean;
  v_name text; v_date date; v_capacity integer; v_price numeric; v_price2 numeric; v_slug text; v_online boolean; v_before jsonb;
begin
  if auth.uid() is null then raise exception 'Inicia sesiÃ³n' using errcode='42501'; end if;
  if p_event_id is null or jsonb_typeof(p_values) is distinct from 'object' then
    raise exception 'Datos invÃ¡lidos' using errcode='22023'; end if;
  if exists(select 1 from jsonb_object_keys(p_values) k where k not in ('name','date','capacity','price','package_name',
    'price2','package_name2','distance','description','image','slug','live_mode','online_enabled','folio_start','reader_id','organizer_id')) then
    raise exception 'Campo no permitido' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_event_id::text,12600));
  select * into e from public.eventos where id=p_event_id for update;
  if e.id is not null then
    select * into c from actv_payments.events where event_id=e.id for update;
    if not actv_payments.is_manager(auth.uid()) and not exists(select 1 from actv_payments.members
      where organizer_id=c.organizer_id and user_id=auth.uid()) then raise exception 'No autorizado' using errcode='42501'; end if;
    v_org:=coalesce(c.organizer_id,'00000000-0000-4000-8000-000000000ac7');
    if p_values ? 'organizer_id' and (p_values->>'organizer_id')::uuid is distinct from v_org then
      raise exception 'No se puede cambiar de organizador' using errcode='42501';
    end if;
    v_before:=jsonb_build_object('event',to_jsonb(e),'configuration',to_jsonb(c));
  else
    if actv_payments.verified_email(auth.uid()) is null then
      raise exception 'Confirma tu correo antes de crear una carrera' using errcode='42501'; end if;
    v_org:=(p_values->>'organizer_id')::uuid;
    perform actv_payments.require_race_owner(v_org);
  end if;
  if p_values ? 'reader_id' and not actv_payments.is_manager(auth.uid()) then
    raise exception 'Solo administraciÃ³n puede configurar terminales' using errcode='42501'; end if;
  if p_values ? 'reader_id' and nullif(p_values->>'reader_id','') is not null and p_values->>'reader_id' !~ '^tmr_[A-Za-z0-9]+$' then
    raise exception 'Terminal invÃ¡lida' using errcode='22023'; end if;
  select name into v_org_name from actv_payments.organizers where id=v_org;
  v_name:=btrim(p_values->>'name');v_date:=(p_values->>'date')::date;v_capacity:=(p_values->>'capacity')::integer;
  v_price:=(p_values->>'price')::numeric;v_price2:=nullif(p_values->>'price2','')::numeric;
  v_slug:=nullif(btrim(p_values->>'slug'),'');v_online:=(p_values->>'online_enabled')::boolean;
  if jsonb_typeof(p_values->'live_mode') is distinct from 'boolean' or jsonb_typeof(p_values->'online_enabled') is distinct from 'boolean'
    then raise exception 'Selecciona el entorno y la publicaciÃ³n' using errcode='22023'; end if;
  v_mode:=(p_values->>'live_mode')::boolean;
  -- Team membership permits draft creation and logistics. Compare under the
  -- existing race lock so an edit cannot change publication via Operations.
  if not coalesce(actv_payments.can_manage(auth.uid(),v_org),false) and (
    v_mode is distinct from coalesce(c.live_mode,false)
    or v_online is distinct from coalesce(c.online_enabled,false)
    or (e.id is not null and (
      v_price is distinct from e.precio_1 or v_price2 is distinct from e.precio_2
      or v_slug is distinct from c.slug
    ))
  ) then
    raise exception 'Solo el responsable de cobros puede cambiar precios, dirección o publicación' using errcode='42501';
  end if;
  if v_name is null or length(v_name) not between 3 and 100 or v_date is null
    or v_capacity is null or v_capacity not between 1 and 20000 or v_price is null or v_price not between 0.01 and 999999.99
    or v_price*100<>trunc(v_price*100) or length(coalesce(p_values->>'package_name','')) not between 1 and 100
    or length(coalesce(p_values->>'distance','')) not between 1 and 45
    or length(coalesce(p_values->>'description',''))>10000 or length(coalesce(p_values->>'image',''))>2000
    or (v_price2 is not null and (v_price2 not between 0.01 and 999999.99 or v_price2*100<>trunc(v_price2*100)
      or length(coalesce(p_values->>'package_name2','')) not between 1 and 100))
    or (v_slug is not null and (v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(v_slug) not between 2 and 80
      or v_slug ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$')) then raise exception 'Revisa los datos de la carrera' using errcode='22023'; end if;
  if e.id is null and (v_date < (now() at time zone 'America/Matamoros')::date or v_date>(now() at time zone 'America/Matamoros')::date+3650)
    then raise exception 'Fecha no disponible' using errcode='22023'; end if;
  v_sold:=exists(select 1 from public.inscripciones where evento_id=p_event_id)
    or exists(select 1 from actv_payments.orders where event_id=p_event_id);
  if e.id is not null and v_sold and (v_name,v_date,v_mode,v_slug) is distinct from (e.nombre_carrera,e.fecha,coalesce(c.live_mode,false),c.slug) then
    raise exception 'La ediciÃ³n ya tiene obligaciones; conserva nombre, fecha, direcciÃ³n y entorno' using errcode='23514'; end if;
  if v_capacity<actv_payments.used(p_event_id) then raise exception 'El cupo no cubre las obligaciones existentes' using errcode='23514'; end if;
  if v_online and (v_price<10 or (v_price2 is not null and v_price2<10)
    or not exists(select 1 from actv_payments.accounts where organizer_id=v_org and live_mode=v_mode and ready))
    then raise exception 'Conecta y verifica la cuenta del entorno antes de publicar' using errcode='23514'; end if;
  if e.id is null then
    if coalesce((p_values->>'folio_start')::integer,1) not between 1 and 99999999 then raise exception 'Folio inicial invÃ¡lido' using errcode='22023'; end if;
    insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,nombre_precio_1,precio_1,nombre_precio_2,precio_2,
      cupo_maximo,folio_inicial,descripcion) values(p_event_id,v_name,v_date,v_org_name,p_values->>'distance',p_values->>'package_name',
      v_price,nullif(p_values->>'package_name2',''),v_price2,v_capacity,coalesce((p_values->>'folio_start')::integer,1),p_values->>'description');
  else
    update public.eventos set nombre_carrera=v_name,fecha=v_date,distancia=p_values->>'distance',nombre_precio_1=p_values->>'package_name',
      precio_1=v_price,nombre_precio_2=nullif(p_values->>'package_name2',''),precio_2=v_price2,cupo_maximo=v_capacity,descripcion=p_values->>'description'
      where id=p_event_id;
  end if;
  -- Optional legacy image column is present in the complete captured baseline;
  -- the bounded payment fixture deliberately omits it.
  if exists(select 1 from pg_attribute where attrelid='public.eventos'::regclass and attname='imagen_evento' and not attisdropped) then
    execute 'update public.eventos set imagen_evento=$1 where id=$2' using nullif(p_values->>'image',''),p_event_id;
  end if;
  insert into actv_payments.events(event_id,organizer_id,live_mode,online_enabled,slug,reader_id)
    values(p_event_id,v_org,v_mode,v_online,v_slug,nullif(p_values->>'reader_id',''))
    on conflict(event_id) do update set
      reader_id=case when events.live_mode is distinct from excluded.live_mode then null
        when p_values ? 'reader_id' then excluded.reader_id else events.reader_id end,
      live_commission_enabled=case when events.live_mode is distinct from excluded.live_mode then false else events.live_commission_enabled end,
      mercadopago_enabled=case when events.live_mode is distinct from excluded.live_mode then false else events.mercadopago_enabled end,
      live_mode=excluded.live_mode,online_enabled=excluded.online_enabled,slug=excluded.slug;
  insert into actv_payments.event_operation_audit(event_id,actor,before_state,after_state)
    select p_event_id,auth.uid(),v_before,jsonb_build_object('event',to_jsonb(ev),'configuration',to_jsonb(cfg))
      from public.eventos ev join actv_payments.events cfg on cfg.event_id=ev.id where ev.id=p_event_id;
  return jsonb_build_object('event_id',p_event_id);
end $$;

create or replace function public.actv_operations_event(p_event_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_value jsonb;
begin
  if not actv_payments.can_operate_event(auth.uid(),p_event_id) then raise exception 'Evento no asignado' using errcode='42501'; end if;
  select to_jsonb(e)||jsonb_build_object('can_sell',actv_payments.can_sell(auth.uid(),e.id),
    'can_publish',coalesce(actv_payments.can_manage(auth.uid(),c.organizer_id),false),
    'can_manage',actv_payments.is_manager(auth.uid()) or exists(select 1 from actv_payments.members where organizer_id=c.organizer_id and user_id=auth.uid()),
    'can_edit_logistics',actv_payments.can_edit_race_logistics(auth.uid(),e.id),
    'public_details',actv_payments.race_logistics_display(e.id),
    'live_mode',coalesce(c.live_mode,false),'online_enabled',coalesce(c.online_enabled,false),'slug',c.slug,
    'reader_id',case when actv_payments.is_manager(auth.uid()) then c.reader_id end,
    'ready',case when actv_payments.can_manage(auth.uid(),c.organizer_id) then coalesce(a.ready,false) else false end,
    'edit_revision',case when actv_payments.is_manager(auth.uid()) or exists(
      select 1 from actv_payments.members where organizer_id=c.organizer_id and user_id=auth.uid())
      then actv_payments.race_edit_revision(e.id) end)
  into v_value from public.eventos e left join actv_payments.events c on c.event_id=e.id
    left join actv_payments.accounts a on a.organizer_id=c.organizer_id and a.live_mode=c.live_mode where e.id=p_event_id;
  return v_value;
end $$;

create or replace function public.actv_race_owners() returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'name',o.name,
    'can_publish',coalesce(actv_payments.can_manage(auth.uid(),o.id),false)) order by o.name,o.id),'[]'::jsonb)
  from actv_payments.organizers o
  where actv_payments.is_manager(auth.uid()) or exists (
    select from actv_payments.members m where m.user_id=auth.uid() and m.organizer_id=o.id
  )
$$;

create or replace function public.actv_organizer_events()
returns jsonb language sql stable security definer set search_path='' as $$
  with owned as (
    select o.id,o.name from actv_payments.members m join actv_payments.organizers o on o.id=m.organizer_id
    where m.user_id=auth.uid() order by o.id
  )
  select jsonb_build_object(
    'organizer_id',(select id from owned order by id limit 1),
    'organizer_name',(select name from owned order by id limit 1),
    'events',coalesce((
      select jsonb_agg(jsonb_build_object('organizer_id',o.id,'organizer_name',o.name,'event_id',e.id,'name',e.nombre_carrera,'slug',c.slug,'date',e.fecha)
        order by e.fecha desc,e.id)
      from actv_payments.events c join public.eventos e on e.id=c.event_id
      join owned o on o.id=c.organizer_id
    ),'[]'::jsonb)
  )
$$;

create or replace function public.actv_organizer_event_detail(p_event_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  context jsonb;
begin
  select jsonb_build_object('organizer_id',c.organizer_id,'organizer_name',o.name,
    'event_id',e.id,'event_name',e.nombre_carrera,'live_mode',c.live_mode,'slug',c.slug,
    'can_publish',coalesce(actv_payments.can_manage(auth.uid(),c.organizer_id),false))
  into context from actv_payments.events c join public.eventos e on e.id=c.event_id
    join actv_payments.organizers o on o.id=c.organizer_id
  where e.id=p_event_id and (actv_payments.is_manager(auth.uid()) or exists(
    select from actv_payments.members m where m.organizer_id=c.organizer_id and m.user_id=auth.uid()));
  if context is null then raise insufficient_privilege; end if;
  if (context->>'can_publish')::boolean then
    context:=context || public.actv_organizer(auth.uid(),p_event_id);
  end if;
  return context || (
    select jsonb_build_object(
      'date', e.fecha, 'distance', e.distancia, 'capacity', e.cupo_maximo,
      'online_relay_size', configuration.online_relay_size,
      'relay_configuration_locked', (configuration.online_enabled or configuration.mercadopago_enabled or exists(select 1 from actv_payments.orders o where o.event_id=e.id and o.channel='online')),
      'public_details', actv_payments.race_information(p_event_id)
    )
    from public.eventos e join actv_payments.events configuration on configuration.event_id=e.id where e.id=p_event_id
  );
end $$;

create or replace function public.actv_set_staff_access(
  p_user uuid,p_name text,p_phone text,p_role text,p_events uuid[] default '{}',p_active boolean default true)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid:=auth.uid();
  v_auth auth.users;
  v_prior actv_payments.staff;
  v_events uuid[];
  v_role text;
  v_label text;
  v_before jsonb;
  v_after jsonb;
begin
  -- Serialize lifecycle changes, then recheck the actor. This also protects
  -- the last-manager invariant across concurrent demotion/revocation requests.
  perform pg_advisory_xact_lock(20261126,12100);
  if not actv_payments.is_manager(v_actor) then
    raise exception 'Acción reservada para administración' using errcode='42501';
  end if;
  if p_active is null or p_events is null or array_length(p_events,1)>1000
    or char_length(btrim(coalesce(p_name,''))) not between 1 and 150
    or char_length(coalesce(p_phone,''))>60 then
    raise exception 'Datos de personal inválidos' using errcode='22023';
  end if;
  v_role:=case p_role when 'Administrador' then 'manager' when 'PDV ACTV' then 'cashier'
    when 'Cajero' then 'cashier' when 'Moderador' then 'moderator' end;
  if v_role is null then raise exception 'Rol de personal inválido' using errcode='22023'; end if;
  select * into v_auth from auth.users where id=p_user;
  if not found then raise exception 'Cuenta de acceso no encontrada' using errcode='P0002'; end if;
  select * into v_prior from actv_payments.staff where user_id=p_user;
  if v_prior.user_id is null and coalesce(v_auth.raw_app_meta_data->>'actv_staff_identity','')<>'true' then
    raise exception 'La cuenta no fue preparada para personal' using errcode='42501';
  end if;
  if p_active and (v_auth.email is null or v_auth.email_confirmed_at is null) then
    raise exception 'Confirma el correo antes de activar el acceso' using errcode='22023';
  end if;
  select coalesce(array_agg(e order by e),'{}') into v_events
    from (select distinct unnest(p_events) e) selected;
  if exists(select from unnest(v_events) e where e is null or not exists(select from public.eventos r where r.id=e)) then
    raise exception 'Carrera asignada no encontrada' using errcode='22023';
  end if;
  if p_role in ('Administrador','PDV ACTV') and cardinality(v_events)>0 then
    raise exception 'Este rol no utiliza asignaciones individuales' using errcode='22023';
  end if;
  if v_prior.role='manager' and v_prior.active and (not p_active or v_role<>'manager')
    and not exists(select from actv_payments.staff where user_id<>p_user and role='manager' and active) then
    raise exception 'Debe conservarse al menos un administrador activo' using errcode='23514';
  end if;
  v_before:=jsonb_build_object('profile',(select to_jsonb(p) from public.perfiles p where id=p_user),
    'kit_events',(select coalesce(jsonb_agg(event_id order by event_id),'[]')
      from actv_payments.staff_events where user_id=p_user and issue_kit),
    'staff',to_jsonb(v_prior),'events',(select coalesce(jsonb_agg(event_id order by event_id),'[]')
      from actv_payments.staff_events where user_id=p_user));
  if not p_active then v_events:='{}'; end if;
  v_label:=case when p_active then p_role else 'Sin acceso' end;
  insert into public.perfiles(id,email,nombre_completo,telefono,rol,eventos_asignados)
    values(p_user,v_auth.email,btrim(p_name),btrim(coalesce(p_phone,'')),v_label,v_events)
    on conflict(id) do update set email=excluded.email,nombre_completo=excluded.nombre_completo,
      telefono=excluded.telefono,rol=excluded.rol,eventos_asignados=excluded.eventos_asignados;
  insert into actv_payments.staff(user_id,role,all_events,active)
    values(p_user,v_role,p_active and p_role='PDV ACTV',p_active)
    on conflict(user_id) do update set role=excluded.role,all_events=excluded.all_events,active=excluded.active;
  -- Preserve custody on unchanged cashier assignments only. A suspension,
  -- role change or reassignment must never restore an earlier grant.
  delete from actv_payments.staff_events where user_id=p_user and (
    not (event_id=any(v_events)) or not coalesce(v_prior.active and v_prior.role='cashier'
      and not v_prior.all_events and p_active and p_role='Cajero',false));
  insert into actv_payments.staff_events(user_id,event_id) select p_user,unnest(v_events)
    on conflict(user_id,event_id) do nothing;
  v_after:=jsonb_build_object('profile',(select to_jsonb(p) from public.perfiles p where id=p_user),
    'kit_events',(select coalesce(jsonb_agg(event_id order by event_id),'[]')
      from actv_payments.staff_events where user_id=p_user and issue_kit),
    'staff',(select to_jsonb(s) from actv_payments.staff s where user_id=p_user),'events',to_jsonb(v_events));
  if v_before is distinct from v_after then
    insert into actv_payments.staff_audit(target_user,actor_user,before_state,after_state)
      values(p_user,v_actor,v_before,v_after);
  end if;
  return jsonb_build_object('user_id',p_user,'active',p_active,'role',v_role,'events',v_events);
end $$;

notify pgrst,'reload schema';
commit;
