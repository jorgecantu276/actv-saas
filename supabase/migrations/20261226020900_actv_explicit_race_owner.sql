begin;

create function public.actv_race_owners() returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'name',o.name) order by o.name,o.id),'[]'::jsonb)
  from actv_payments.organizers o
  where actv_payments.is_manager(auth.uid()) or exists (
    select from actv_payments.members m where m.user_id=auth.uid() and m.organizer_id=o.id
  )
$$;
revoke all on function public.actv_race_owners() from public,anon,service_role;
grant execute on function public.actv_race_owners() to authenticated;

create function actv_payments.require_race_owner(p_owner uuid) returns void
language plpgsql set search_path='' as $$
begin
  if p_owner is null then
    raise exception 'Selecciona el organizador de la carrera' using errcode='22023';
  end if;
  if actv_payments.is_manager(auth.uid()) then
    perform from actv_payments.organizers where id=p_owner for key share;
  else
    perform from actv_payments.members where user_id=auth.uid() and organizer_id=p_owner for key share;
  end if;
  if not found then raise exception 'Organizador no autorizado' using errcode='42501'; end if;
end $$;
revoke all on function actv_payments.require_race_owner(uuid) from public,anon,authenticated,service_role;

-- Preserve the existing validation, accounting lock and event audit on both entry points.
create function actv_payments.write_race(p_event_id uuid,p_values jsonb) returns jsonb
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

revoke all on function actv_payments.write_race(uuid,jsonb) from public,anon,authenticated,service_role;

-- Older clients may create with an explicit owner. Every full update requires a revision.
create or replace function public.actv_operations_save_event(p_event_id uuid,p_values jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null then raise exception 'Inicia sesión' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_event_id::text,12600));
  if exists(select from public.eventos where id=p_event_id) then
    raise exception 'Recarga la carrera antes de editar' using errcode='42501';
  end if;
  return actv_payments.write_race(p_event_id,p_values);
end $$;

create or replace function public.actv_operations_save_event_guarded(
  p_event_id uuid, p_expected_revision text, p_values jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare owner_id uuid; result jsonb;
begin
  if auth.uid() is null then raise exception 'Inicia sesión' using errcode='42501'; end if;
  if p_event_id is null then raise exception 'Datos inválidos' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_event_id::text,12600));
  perform 1 from public.eventos where id=p_event_id for update;
  if not found then raise exception 'Evento no asignado' using errcode='42501'; end if;
  select organizer_id into owner_id from actv_payments.events where event_id=p_event_id for update;
  if not actv_payments.is_manager(auth.uid()) and not exists(
    select 1 from actv_payments.members where organizer_id=owner_id and user_id=auth.uid()
  ) then raise exception 'No autorizado' using errcode='42501'; end if;
  if p_expected_revision is null or p_expected_revision is distinct from actv_payments.race_edit_revision(p_event_id) then
    raise exception 'La carrera cambió en otra sesión. Recarga sus datos antes de guardar.' using errcode='PT409';
  end if;
  result:=actv_payments.write_race(p_event_id,p_values);
  return result || jsonb_build_object('event',public.actv_operations_event(p_event_id));
end $$;
create or replace function public.actv_configure_event(p_event_id uuid,p_online_enabled boolean,
  p_reader_id text default null,p_slug text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare e public.eventos; c actv_payments.events; v_values jsonb;
begin
  perform public.actv_organizer(auth.uid(),p_event_id);
  if p_online_enabled is null and (nullif(btrim(p_slug),'') is null or p_reader_id is not null) then
    raise exception 'Se requiere la dirección de inscripción' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_event_id::text,12600));
  select * into strict e from public.eventos where id=p_event_id for update;
  select * into strict c from actv_payments.events where event_id=p_event_id for update;
  v_values:=jsonb_build_object('name',e.nombre_carrera,'date',e.fecha,'capacity',e.cupo_maximo,
    'price',e.precio_1,'package_name',e.nombre_precio_1,'price2',e.precio_2,'package_name2',e.nombre_precio_2,
    'distance',e.distancia,'description',e.descripcion,'image',to_jsonb(e)->>'imagen_evento',
    'slug',coalesce(p_slug,c.slug),'live_mode',c.live_mode,'online_enabled',coalesce(p_online_enabled,c.online_enabled));
  if p_reader_id is not null then v_values:=v_values||jsonb_build_object('reader_id',p_reader_id); end if;
  perform actv_payments.write_race(p_event_id,v_values);
  return public.actv_organizer(auth.uid(),p_event_id);
end $$;

create or replace function public.actv_create_race_draft_once(p_event_id uuid,p_values jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare owner_id uuid;
begin
  if auth.uid() is null then raise exception 'Inicia sesiÃ³n' using errcode='42501'; end if;
  if p_event_id is null or jsonb_typeof(p_values) is distinct from 'object'
    or p_values->'online_enabled' is distinct from 'false'::jsonb then
    raise exception 'Solo se puede crear un borrador sin inscripciones abiertas' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_event_id::text,12600));
  perform actv_payments.require_race_owner((p_values->>'organizer_id')::uuid);
  if exists(select 1 from public.eventos where id=p_event_id) then
    select organizer_id into owner_id from actv_payments.events where event_id=p_event_id;
    if owner_id is distinct from (p_values->>'organizer_id')::uuid then
      raise exception 'No autorizado' using errcode='42501';
    end if;
    return jsonb_build_object('event_id',p_event_id,'created',false);
  end if;

  return actv_payments.write_race(p_event_id,p_values)||jsonb_build_object('created',true);
end $$;
notify pgrst,'reload schema';
commit;
