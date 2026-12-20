begin;

-- Every revision is immutable. A saved draft leaves the previous approved text
-- in force until a manager explicitly publishes a replacement or withdraws it.
create table actv_payments.privacy_policy_revisions (
  revision integer primary key check (revision > 0),
  action text not null check (action in ('draft','publish','withdraw')),
  controller_name text not null,
  domicile text not null,
  arco_email text not null,
  notice_text text not null,
  source_reference text not null,
  actor uuid not null references auth.users(id),
  recorded_at timestamptz not null default clock_timestamp()
);
alter table actv_payments.privacy_policy_revisions enable row level security;
revoke all on actv_payments.privacy_policy_revisions from public,anon,authenticated,service_role;
create trigger actv_privacy_revision_immutable before update or delete on actv_payments.privacy_policy_revisions
for each row execute function actv_payments.guard_registration_audit();

create function actv_payments.privacy_published() returns jsonb
language sql stable set search_path='' as $$
  select case when action='publish' then jsonb_build_object(
    'revision',revision,'controller_name',controller_name,'domicile',domicile,
    'arco_email',arco_email,'notice_text',notice_text,'published_at',recorded_at) end
  from actv_payments.privacy_policy_revisions where action in ('publish','withdraw')
  order by revision desc limit 1
$$;
create function actv_payments.privacy_ready() returns boolean
language sql stable set search_path='' as $$
  select actv_payments.privacy_published() is not null
$$;
create function public.actv_public_privacy_policy() returns jsonb
language sql stable security definer set search_path='' as $$
  select actv_payments.privacy_published()
$$;
create function public.actv_admin_privacy_policy() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not actv_payments.is_manager(auth.uid()) then raise insufficient_privilege; end if;
  return jsonb_build_object('latest',(select to_jsonb(p) - 'actor' from actv_payments.privacy_policy_revisions p order by revision desc limit 1),
    'published',actv_payments.privacy_published());
end $$;

create function public.actv_save_privacy_policy(p_expected_revision integer,p_action text,
  p_controller_name text,p_domicile text,p_arco_email text,p_notice_text text,p_source_reference text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare current_revision integer; controller text:=btrim(coalesce(p_controller_name,''));
  address text:=btrim(coalesce(p_domicile,'')); email text:=btrim(coalesce(p_arco_email,''));
  notice text:=btrim(coalesce(p_notice_text,'')); source text:=btrim(coalesce(p_source_reference,''));
begin
  -- Existing staff authorization lock and a dedicated policy lock serialize
  -- publication against live order acceptance and payment enablement.
  perform pg_advisory_xact_lock(20261126,12100);
  if not actv_payments.is_manager(auth.uid()) then raise insufficient_privilege; end if;
  if p_action is null or p_action not in ('draft','publish','withdraw') or p_expected_revision is null
    or length(controller)>250 or length(address)>1000 or length(email)>254 or length(notice)>17000
    or length(source)>1500 then
    raise exception 'Datos del aviso inválidos' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(20261218,16800);
  select coalesce(max(revision),0) into current_revision from actv_payments.privacy_policy_revisions;
  if current_revision<>p_expected_revision then
    raise exception 'El aviso cambió. Actualiza los datos antes de guardar.' using errcode='23514';
  end if;
  if p_action='publish' and (
    length(controller)<2 or length(address)<5
    or email !~ '^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$'
    or length(notice)<10 or length(source)<3) then
    raise exception 'Completa la identidad, domicilio, correo ARCO, texto y referencia aprobada.' using errcode='22023';
  end if;
  if p_action='withdraw' and not actv_payments.privacy_ready() then
    raise exception 'No hay un aviso publicado para retirar.' using errcode='23514';
  end if;
  insert into actv_payments.privacy_policy_revisions(revision,action,controller_name,domicile,arco_email,notice_text,source_reference,actor)
    values(current_revision+1,p_action,controller,address,email,notice,source,auth.uid());
  return public.actv_admin_privacy_policy();
end $$;

-- The existing event-specific document remains authoritative when set. For a
-- live event without one, show the published baseline and snapshot its unique
-- version and full text through the existing item-acceptance trigger.
create or replace function actv_payments.registration_policy(p_event uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('required_fields',coalesce(p.required_fields,array[
    'nombre','apellido','telefono','telefono_emergencia','talla_playera']),
    'notice_version',coalesce(p.notice_version,case when baseline.value is not null then 'ACTV-'||(baseline.value->>'revision') end),
    'notice_text',coalesce(p.notice_text,case when baseline.value is not null then concat_ws(E'\n\n',
      'Responsable: '||(baseline.value->>'controller_name'),'Domicilio: '||(baseline.value->>'domicile'),
      'Contacto ARCO: '||(baseline.value->>'arco_email'),baseline.value->>'notice_text') end),
    'waiver_version',p.waiver_version,'waiver_text',p.waiver_text,
    'revision',coalesce(p.revision,0),'configured_at',p.configured_at,
    'global_notice_revision',baseline.value->'revision',
    'inherits_global_notice',p.notice_version is null and baseline.value is not null,
    'event_notice_version',p.notice_version,'event_notice_text',p.notice_text)
  from (select p_event as event_id) e left join actv_payments.registration_policies p using(event_id)
  left join actv_payments.events c using(event_id)
  left join lateral (select case when c.live_mode then actv_payments.privacy_published() end as value) baseline on true
$$;

create function actv_payments.guard_live_privacy_order() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.live_mode then
    perform pg_advisory_xact_lock_shared(20261218,16800);
    if not actv_payments.privacy_ready() then
      raise exception 'Ventas reales requieren el aviso de privacidad publicado por ACTV.' using errcode='23514';
    end if;
  end if;
  return new;
end $$;
-- Runs alphabetically before the existing actv_snapshot_order trigger.
create trigger actv_privacy_live_order before insert on actv_payments.orders
for each row execute function actv_payments.guard_live_privacy_order();

create function actv_payments.guard_live_privacy_enable() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if not new.live_mode or not (new.online_enabled or new.mercadopago_enabled) then return new; end if;
  if tg_op='UPDATE' and old.live_mode
    and (not new.online_enabled or old.online_enabled)
    and (not new.mercadopago_enabled or old.mercadopago_enabled) then
    return new;
  end if;
  perform pg_advisory_xact_lock_shared(20261218,16800);
  if not actv_payments.privacy_ready() then
    raise exception 'Publica el aviso de privacidad de ACTV antes de habilitar inscripciones reales.' using errcode='23514';
  end if;
  return new;
end $$;
create trigger actv_privacy_live_enable before insert or update of live_mode,online_enabled,mercadopago_enabled
on actv_payments.events for each row execute function actv_payments.guard_live_privacy_enable();

-- Keep editorial/community entries visible while preventing unavailable
-- purchase links from exposing a new live checkout.
create or replace function public.actv_public_race_schedule(p_live_mode boolean default false) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(
    entry.value || jsonb_build_object(
      'venue', logistics.venue,
      'start_time', left(logistics.start_time::text, 5),
      'image_url', nullif(btrim(event.imagen_evento), ''),
      'phase', coalesce(lifecycle.phase, 'scheduled'),
      'sales_paused', coalesce(lifecycle.sales_paused, false) or actv_payments.new_sales_paused()
        or (p_live_mode and not actv_payments.privacy_ready()),
      'public_message', coalesce(lifecycle.public_message, '')
    ) order by entry.position), '[]'::jsonb)
  from jsonb_array_elements(actv_payments.public_races_before_lifecycle(p_live_mode))
    with ordinality as entry(value, position)
  join public.eventos event on event.id=(entry.value->>'event_id')::uuid
  left join actv_payments.race_logistics logistics on logistics.event_id=(entry.value->>'event_id')::uuid
  left join actv_payments.event_lifecycle lifecycle on lifecycle.event_id=(entry.value->>'event_id')::uuid
$$;
create or replace function public.actv_public_race_info(p_slug text, p_live_mode boolean default false) returns jsonb
language sql stable security definer set search_path='' as $$
  select case when actv_payments.new_sales_paused() or (event.live_mode and not actv_payments.privacy_ready())
    then actv_payments.race_information(event.event_id) || jsonb_build_object('sales_paused', true)
    else actv_payments.race_information(event.event_id) end
  from actv_payments.catalog_before_lifecycle(null, p_slug) catalog(value)
  join actv_payments.events event on event.event_id=(catalog.value->>'event_id')::uuid
  where length(p_slug) between 1 and 160 and event.live_mode=p_live_mode
$$;
create or replace function public.actv_public_races(p_live_mode boolean default false) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(r.value),'[]'::jsonb)
  from jsonb_array_elements(actv_payments.public_races_before_lifecycle(p_live_mode)) r(value)
  where (not p_live_mode or actv_payments.privacy_ready())
    and not exists(select 1 from actv_payments.event_lifecycle l where l.event_id=(r.value->>'event_id')::uuid and l.sales_paused)
$$;
create or replace function public.actv_public_community_calendar(p_live_mode boolean default false) returns jsonb
language sql stable security definer set search_path='' as $$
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
  where entry.published
$$;

revoke all on function actv_payments.privacy_published(),actv_payments.privacy_ready(),
  actv_payments.guard_live_privacy_order(),actv_payments.guard_live_privacy_enable() from public,anon,authenticated,service_role;
revoke all on function public.actv_public_privacy_policy(),public.actv_admin_privacy_policy(),
  public.actv_save_privacy_policy(integer,text,text,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.actv_public_privacy_policy() to anon,authenticated,service_role;
grant execute on function public.actv_admin_privacy_policy(),
  public.actv_save_privacy_policy(integer,text,text,text,text,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
