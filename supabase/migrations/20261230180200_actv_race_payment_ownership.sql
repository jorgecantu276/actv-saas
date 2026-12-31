-- Payment identity is distinct from editing, publishing and ACTV support.
begin;

alter table actv_payments.organizers add column mp_link_event uuid;
create table actv_payments.payment_owners (
  organizer_id uuid primary key,
  user_id uuid not null,
  assigned_by uuid not null check (assigned_by<>user_id),
  assigned_at timestamptz not null default clock_timestamp(),
  reason text not null check (length(btrim(reason)) between 10 and 300),
  foreign key(organizer_id,user_id) references actv_payments.members(organizer_id,user_id) on delete cascade
);
create table actv_payments.payment_owner_history (
  id bigint generated always as identity primary key,
  organizer_id uuid not null, user_id uuid not null, assigned_by uuid not null,
  assigned_at timestamptz not null, reason text not null,
  action text not null check(action in ('INSERT','DELETE')),
  recorded_at timestamptz not null default clock_timestamp(), actor uuid
);
create index payment_owner_history_org on actv_payments.payment_owner_history(organizer_id);
alter table actv_payments.payment_owners enable row level security;
alter table actv_payments.payment_owner_history enable row level security;
revoke all on actv_payments.payment_owners,actv_payments.payment_owner_history from public,anon,authenticated,service_role;

create function actv_payments.audit_payment_owner() returns trigger
language plpgsql security definer set search_path='' as $$
declare r actv_payments.payment_owners;
begin
  if tg_op='INSERT' then
    r:=new;
  else
    r:=old;
    -- A later reappointment of the same user must not revive a stale callback.
    update actv_payments.organizers set mercadopago_oauth_generation=null,mp_link_event=null
      where id=r.organizer_id and mp_link_event is not null;
  end if;
  insert into actv_payments.payment_owner_history(organizer_id,user_id,assigned_by,assigned_at,reason,action,actor)
    values(r.organizer_id,r.user_id,r.assigned_by,r.assigned_at,r.reason,tg_op,auth.uid());
  return null;
end $$;
create trigger audit_payment_owner after insert or delete on actv_payments.payment_owners
  for each row execute function actv_payments.audit_payment_owner();

create function actv_payments.retire_payment_owner() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  delete from actv_payments.payment_owners where organizer_id=old.organizer_id and user_id=old.user_id;
  return null;
end $$;
create trigger retire_payment_owner after update of payment_admin on actv_payments.members
  for each row when (old.payment_admin and not new.payment_admin)
  execute function actv_payments.retire_payment_owner();

create function actv_payments.is_payment_owner(p_user uuid,p_organizer uuid)
returns boolean language sql stable set search_path='' as $$
  select exists(select from actv_payments.payment_owners w
    join actv_payments.members m using(organizer_id,user_id)
    where w.organizer_id=p_organizer and w.user_id=p_user and m.payment_admin
      and actv_payments.verified_email(p_user) is not null)
$$;

create function actv_payments.require_payment_owner(p_user uuid,p_organizer uuid)
returns void language plpgsql set search_path='' as $$
begin
  perform from actv_payments.members m join actv_payments.payment_owners w using(organizer_id,user_id)
    where m.organizer_id=p_organizer and m.user_id=p_user and m.payment_admin
      and actv_payments.verified_email(p_user) is not null for share of m,w;
  if not found then raise insufficient_privilege; end if;
end $$;

-- ACTV must verify existing organizers explicitly. No inference from staff, first member or account.
create function public.actv_assign_payment_owner(p_organizer uuid,p_user uuid,p_email text,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); current_owner uuid;
begin
  if actv_payments.is_manager(actor) is distinct from true or actor=p_user then raise insufficient_privilege; end if;
  if length(btrim(coalesce(p_reason,''))) not between 10 and 300 then raise invalid_parameter_value; end if;
  perform from actv_payments.organizers where id=p_organizer for update;
  perform from actv_payments.members where organizer_id=p_organizer and user_id=p_user and payment_admin for share;
  if not found or p_email is null or actv_payments.verified_email(p_user) is distinct from p_email then
    raise insufficient_privilege;
  end if;
  select user_id into current_owner from actv_payments.payment_owners where organizer_id=p_organizer;
  if current_owner=p_user then return; end if;
  if current_owner is not null then raise exception 'Ya existe propietario' using errcode='PT409'; end if;
  insert into actv_payments.payment_owners(organizer_id,user_id,assigned_by,reason)
    values(p_organizer,p_user,actor,btrim(p_reason));
end $$;
revoke all on function public.actv_assign_payment_owner(uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.actv_assign_payment_owner(uuid,uuid,text,text) to authenticated;
revoke all on function actv_payments.is_payment_owner(uuid,uuid),actv_payments.require_payment_owner(uuid,uuid),
  actv_payments.retire_payment_owner(),actv_payments.audit_payment_owner() from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.actv_review_organizer(p_request uuid, p_approve boolean, p_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid:=auth.uid();
  a actv_payments.organizer_applications;
  verified text;
  created uuid;
begin
  if actv_payments.is_manager(actor) is distinct from true then raise insufficient_privilege; end if;
  if p_approve is null then raise invalid_parameter_value; end if;
  select * into a from actv_payments.organizer_applications where id=p_request for update;
  if not found or a.applicant=actor then raise insufficient_privilege; end if;
  if a.decision is not null then
    if (a.decision='approved')<>p_approve then raise exception 'Solicitud resuelta' using errcode='PT409'; end if;
    return jsonb_build_object('status',a.decision);
  end if;
  perform pg_advisory_xact_lock(hashtextextended(a.applicant::text,11600));
  if p_approve then
    verified:=actv_payments.verified_email(a.applicant);
    if verified is null or verified is distinct from p_email
       or exists(select from actv_payments.members where user_id=a.applicant) then
      raise exception 'Revisa el acceso actual' using errcode='PT409';
    end if;
    insert into public.perfiles(id,email,rol) values(a.applicant,verified,'Sin acceso') on conflict(id) do nothing;
    insert into actv_payments.organizers(name) values(a.name) returning id into created;
    insert into actv_payments.members(organizer_id,user_id,payment_admin) values(created,a.applicant,true);
    perform public.actv_assign_payment_owner(created,a.applicant,verified,'Solicitud aprobada '||a.id::text);
  end if;
  update actv_payments.organizer_applications set reviewer=actor,reviewed_at=clock_timestamp(),
    decision=case when p_approve then 'approved' else 'declined' end,organization=created
    where id=a.id returning * into a;
  return jsonb_build_object('status',a.decision);
end $function$;

-- Freeze the existing routing, including legacy dual-channel events. New races
-- have no default. An explicit switch leaves sales closed until publication.
alter table actv_payments.events add column online_provider text
  check (online_provider in ('stripe','mercadopago'));
update actv_payments.events e set online_provider=coalesce(o.payment_provider_preference,
  case when e.online_enabled and not e.mercadopago_enabled then 'stripe'
       when e.mercadopago_enabled and not e.online_enabled then 'mercadopago' end)
from actv_payments.organizers o where e.organizer_id=o.id
  and (o.payment_provider_preference is not null or e.online_enabled<>e.mercadopago_enabled);
drop trigger sync_edition_preference on actv_payments.organizers;

create function actv_payments.provider_locked(p_event uuid)
returns boolean language sql stable set search_path='' as $$
  select exists(select from actv_payments.orders r where r.event_id=p_event and
    (r.state in ('issued','review','voided') or (r.state='pending' and r.channel='online')
      or exists(select from actv_payments.captures c where c.order_id=r.id)))
    or exists(select from public.inscripciones i where i.evento_id=p_event and i.monto_pagado>0)
$$;
revoke all on function actv_payments.provider_locked(uuid) from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION actv_payments.catalog_without_pilot_gate(p_event_id uuid DEFAULT NULL::uuid, p_slug text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id',e.id,'event_id',e.id,'slug',coalesce(c.slug,e.id::text),
    'name',e.nombre_carrera,'date',e.fecha,'description',e.descripcion,'currency','mxn',
    'payment_providers',array_remove(array[
      case when c.online_enabled and a.ready and (c.online_provider is null or c.online_provider='stripe') then 'stripe' end,
      case when not c.live_mode and c.mercadopago_enabled and m.ready and not coalesce(k.needs_reauthorization,false) and (c.online_provider is null or c.online_provider='mercadopago') then 'mercadopago' end],null),
    'available',greatest(0,e.cupo_maximo-actv_payments.used(e.id)),'options',p.options,'packages',p.options)
  from public.eventos e join actv_payments.events c on e.id=c.event_id
  left join actv_payments.accounts a on a.organizer_id=c.organizer_id and a.live_mode=c.live_mode
  left join actv_payments.mercadopago_accounts m on m.organizer_id=c.organizer_id and m.live_mode=c.live_mode
  left join actv_payments.mercadopago_credentials k on k.organizer_id=c.organizer_id and k.live_mode=c.live_mode
  cross join lateral (
    select jsonb_agg(jsonb_build_object('id',n,'package',n,'name',label,'amount',(price*100)::bigint,
      'amountMinor',(price*100)::bigint,'currency','mxn') order by n) as options
    from (values (1,e.nombre_precio_1,e.precio_1),(2,e.nombre_precio_2,e.precio_2)) x(n,label,price)
    where label is not null and price between 10 and 999999.99 and price*100=trunc(price*100)
      and (not c.live_commission_enabled or price > 15)
  ) p
  where ((p_event_id is not null and e.id=p_event_id)
    or (p_event_id is null and (c.slug=p_slug or e.id::text=p_slug)))
    and e.activo and e.fecha >= (now() at time zone 'America/Matamoros')::date
    and ((c.online_enabled and a.ready and (c.online_provider is null or c.online_provider='stripe'))
      or (not c.live_mode and c.mercadopago_enabled and m.ready and not coalesce(k.needs_reauthorization,false) and (c.online_provider is null or c.online_provider='mercadopago'))) and p.options is not null
  order by (c.slug=p_slug) desc nulls last limit 1
$function$;

CREATE OR REPLACE FUNCTION public.actv_mp_direct_available(p_event_id uuid, p_collector_id text, p_live_mode boolean)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from actv_payments.events e join actv_payments.mercadopago_accounts a
    on a.organizer_id=e.organizer_id and a.live_mode=e.live_mode
    where e.event_id=p_event_id and e.live_mode=p_live_mode and e.mercadopago_enabled and not e.live_mode
      and (e.online_provider is null or e.online_provider='mercadopago')
      and not exists(select from actv_payments.mercadopago_credentials k
        where k.organizer_id=e.organizer_id and k.live_mode=e.live_mode and k.needs_reauthorization)
      and a.ready and a.collector_id=p_collector_id)
$function$;

CREATE OR REPLACE FUNCTION actv_payments.enforce_organizer_payment_provider()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_provider text;
begin
  if new.channel='online' then
    select online_provider into strict v_provider from actv_payments.events
      where event_id=new.event_id and organizer_id=new.organizer_id and live_mode=new.live_mode for share;
    if new.payment_provider='mercadopago' and (new.live_mode or exists(
      select from actv_payments.mercadopago_credentials k where k.organizer_id=new.organizer_id
        and k.live_mode=new.live_mode and k.needs_reauthorization)) then
      raise exception 'Canal no disponible' using errcode='23514';
    end if;
    if v_provider is not null and v_provider is distinct from new.payment_provider then
      raise exception 'El organizador seleccionó otro proveedor de pago' using errcode='23514';
    end if;
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION actv_payments.guard_provider_publication()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_provider text; v_enable_stripe boolean; v_enable_mp boolean;
begin
  if tg_op='INSERT' then
    v_enable_stripe:=new.online_enabled;
    v_enable_mp:=new.mercadopago_enabled;
  else
    v_enable_stripe:=new.online_enabled and not old.online_enabled;
    v_enable_mp:=new.mercadopago_enabled and not old.mercadopago_enabled;
  end if;
  if not (v_enable_stripe or v_enable_mp) then return new; end if;
  v_provider:=new.online_provider;
  if (v_enable_stripe and v_provider='mercadopago')
    or (v_enable_mp and (v_provider='stripe' or new.live_mode)) then
    raise exception 'El proveedor seleccionado no permite abrir este canal' using errcode='23514'; end if;
  return new;
end $function$;

-- Previews describe exactly the one published race that will close.
drop function actv_payments.provider_change_impact(uuid,text);
create function actv_payments.provider_change_impact(p_event uuid,p_provider text)
returns jsonb language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'name',e.nombre_carrera,
    'date',e.fecha,'live_mode',c.live_mode)),'[]'::jsonb)
  from actv_payments.events c join public.eventos e on e.id=c.event_id
  where c.event_id=p_event and c.online_provider is distinct from p_provider
    and (c.online_enabled or c.mercadopago_enabled)
$$;
revoke all on function actv_payments.provider_change_impact(uuid,text) from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.actv_preview_organizer_payment_provider(p_event_id uuid, p_provider text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_organizer uuid; v_previous text;
begin
  if p_provider is null or p_provider not in ('stripe','mercadopago') then
    raise exception 'Proveedor no válido' using errcode='22023'; end if;
  select e.organizer_id,e.online_provider into v_organizer,v_previous
    from actv_payments.events e where e.event_id=p_event_id;
  if v_organizer is null or not actv_payments.is_payment_owner(auth.uid(),v_organizer) then
    raise exception 'Organizador no autorizado' using errcode='42501'; end if;
  if v_previous is distinct from p_provider and actv_payments.provider_locked(p_event_id) then
    raise exception 'La carrera tiene pagos o pedidos en curso' using errcode='PT409'; end if;
  if p_provider='mercadopago' and exists(select from actv_payments.events where event_id=p_event_id and live_mode)
    then raise exception 'Proveedor de prueba' using errcode='23514'; end if;
  return jsonb_build_object('provider',v_previous,'affected_races',actv_payments.provider_change_impact(p_event_id,p_provider));
end $function$;

CREATE OR REPLACE FUNCTION public.actv_set_organizer_payment_provider_guarded(p_event_id uuid, p_provider text, p_expected_provider text, p_confirm_unavailable uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_organizer uuid; v_previous text; v_impact jsonb; v_expected uuid[]; v_confirmed uuid[];
begin
  if p_provider is null or p_provider not in ('stripe','mercadopago') then
    raise exception 'Proveedor no válido' using errcode='22023'; end if;
  select organizer_id into v_organizer from actv_payments.events where event_id=p_event_id;
  if not actv_payments.is_payment_owner(auth.uid(),v_organizer) then raise insufficient_privilege; end if;
  perform from public.eventos where id=p_event_id for update;
  select online_provider into v_previous from actv_payments.events
    where event_id=p_event_id and organizer_id=v_organizer for update;
  if not found then raise insufficient_privilege; end if;
  perform actv_payments.require_payment_owner(auth.uid(),v_organizer);
  if v_previous is distinct from p_provider and actv_payments.provider_locked(p_event_id) then
    raise exception 'La carrera tiene pagos o pedidos en curso' using errcode='PT409'; end if;
  if p_provider='mercadopago' and exists(select from actv_payments.events where event_id=p_event_id and live_mode)
    then raise exception 'Proveedor de prueba' using errcode='23514'; end if;
  if v_previous is distinct from p_expected_provider then
    raise exception 'El proveedor cambió. Revisa el impacto nuevamente.' using errcode='PT409'; end if;
  v_impact:=actv_payments.provider_change_impact(p_event_id,p_provider);
  select coalesce(array_agg((x->>'id')::uuid order by (x->>'id')::uuid),'{}'::uuid[])
    into v_expected from jsonb_array_elements(v_impact) x;
  select coalesce(array_agg(id order by id),'{}'::uuid[]) into v_confirmed from unnest(p_confirm_unavailable) id;
  if p_confirm_unavailable is null or v_expected is distinct from v_confirmed then
    raise exception 'Revisa la inscripción de esta carrera antes de cambiar el proveedor' using errcode='PT409'; end if;
  if v_previous is distinct from p_provider then
    update actv_payments.events set online_provider=p_provider,online_enabled=false,mercadopago_enabled=false
      where event_id=p_event_id;
    update actv_payments.organizers set mercadopago_oauth_generation=null,mp_link_event=null
      where id=v_organizer and mp_link_event=p_event_id;
    insert into actv_payments.organizer_provider_change_audit
      (organizer_id,event_id,actor,previous_provider,selected_provider,affected_races)
    values (v_organizer,p_event_id,auth.uid(),v_previous,p_provider,v_impact);
  end if;
  return jsonb_build_object('organizer_id',v_organizer,'provider',p_provider,'affected_races',v_impact);
end $function$;

CREATE OR REPLACE FUNCTION public.actv_organizer_payment_provider(p_event_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_organizer uuid; v_provider text;
begin
  select e.organizer_id into v_organizer from actv_payments.events e where e.event_id=p_event_id;
  if v_organizer is null or not actv_payments.can_manage(auth.uid(),v_organizer) then
    raise exception 'Organizador no autorizado' using errcode='42501';
  end if;
  select online_provider into v_provider from actv_payments.events where event_id=p_event_id;
  return jsonb_build_object('organizer_id',v_organizer,'provider',v_provider);
end $function$;

CREATE OR REPLACE FUNCTION public.actv_organizer_payment_status(p_event_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  e actv_payments.events;
begin
  select * into e from actv_payments.events where event_id=p_event_id;
  if not found or actv_payments.can_manage(auth.uid(),e.organizer_id) is distinct from true then
    raise insufficient_privilege;
  end if;
  return jsonb_build_object('provider',e.online_provider,'live_mode',e.live_mode,
    'is_payment_owner',actv_payments.is_payment_owner(auth.uid(),e.organizer_id),
    'provider_locked',actv_payments.provider_locked(p_event_id),
    'online_enabled',case when e.online_provider='mercadopago' then e.mercadopago_enabled else e.online_enabled end,
    'ready',case when e.online_provider='mercadopago' then not e.live_mode and exists(
      select from actv_payments.mercadopago_accounts a join actv_payments.mercadopago_credentials k
        using(organizer_id,live_mode,collector_id)
      where a.organizer_id=e.organizer_id and a.live_mode=e.live_mode and a.ready and not k.needs_reauthorization)
      else exists(select from actv_payments.accounts a where a.organizer_id=e.organizer_id
        and a.live_mode=e.live_mode and a.ready) end);
end $function$;

CREATE OR REPLACE FUNCTION actv_payments.race_context(p_operator uuid, p_event_id uuid, p_live_mode boolean DEFAULT NULL::boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not exists(select 1 from actv_payments.events e where e.event_id=p_event_id
    and actv_payments.can_manage(p_operator,e.organizer_id)) then
    raise exception 'Organizador no asignado al evento' using errcode='42501';
  end if;
  return (select jsonb_build_object('organizer_id',e.organizer_id,'account_id',case when actv_payments.is_payment_owner(p_operator,e.organizer_id) then a.account_id end,
    'live_mode',coalesce(p_live_mode,e.live_mode),'ready',coalesce(a.ready,false),
    'online_enabled',e.online_enabled and coalesce(p_live_mode,e.live_mode)=e.live_mode,
    'terminal_reader_id',case when actv_payments.is_manager(p_operator) then e.reader_id end,'event_id',e.event_id,'slug',coalesce(e.slug,e.event_id::text),'event_name',v.nombre_carrera)
    from actv_payments.events e join public.eventos v on v.id=e.event_id
    left join actv_payments.accounts a on a.organizer_id=e.organizer_id and a.live_mode=coalesce(p_live_mode,e.live_mode)
    where e.event_id=p_event_id);
end $function$;

revoke all on function actv_payments.race_context(uuid,uuid,boolean) from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.actv_organizer_event_detail(p_event_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    context:=context || actv_payments.race_context(auth.uid(),p_event_id);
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
end $function$;

CREATE OR REPLACE FUNCTION public.actv_configure_event(p_event_id uuid, p_online_enabled boolean, p_reader_id text DEFAULT NULL::text, p_slug text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare e public.eventos; c actv_payments.events; v_values jsonb;
begin
  perform actv_payments.race_context(auth.uid(),p_event_id);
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
  return actv_payments.race_context(auth.uid(),p_event_id);
end $function$;

CREATE OR REPLACE FUNCTION public.actv_set_online_relay(p_event_id uuid, p_team_size integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_configuration actv_payments.events; v_capacity integer;
begin
  perform actv_payments.race_context(auth.uid(),p_event_id);
  if p_team_size is not null and (p_team_size<2 or p_team_size>20) then
    raise exception 'El relevo debe tener entre 2 y 20 participantes' using errcode='22023';
  end if;
  select cupo_maximo into strict v_capacity from public.eventos where id=p_event_id for update;
  select * into strict v_configuration from actv_payments.events where event_id=p_event_id for update;
  -- Recheck permission and event identity under lock. No changes to an existing online contract.
  perform actv_payments.race_context(auth.uid(),p_event_id);
  if p_team_size is not null and (v_capacity is null or p_team_size>v_capacity) then
    raise exception 'El equipo excede el cupo de la carrera' using errcode='22023';
  end if;
  if v_configuration.online_relay_size is distinct from p_team_size then
    if v_configuration.online_enabled or v_configuration.mercadopago_enabled or exists (
      select 1 from actv_payments.orders where event_id=p_event_id and channel='online'
    ) then raise exception 'Cierra las inscripciones antes de definir la modalidad y conserva los pedidos existentes' using errcode='23514'; end if;
    update actv_payments.events set online_relay_size=p_team_size where event_id=p_event_id;
  end if;
  return public.actv_organizer_event_detail(p_event_id);
end $function$;

CREATE OR REPLACE FUNCTION public.actv_organizer(p_operator uuid, p_event_id uuid, p_live_mode boolean DEFAULT NULL::boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not exists(select 1 from actv_payments.events e where e.event_id=p_event_id
    and actv_payments.is_payment_owner(p_operator,e.organizer_id)
    and (p_live_mode is null or p_live_mode=e.live_mode)) then
    raise exception 'Organizador no asignado al evento' using errcode='42501';
  end if;
  return (select jsonb_build_object('organizer_id',e.organizer_id,'provider',e.online_provider,'account_id',case when e.online_provider='stripe' then a.account_id end,
    'live_mode',coalesce(p_live_mode,e.live_mode),'ready',coalesce(a.ready,false),
    'online_enabled',e.online_enabled and coalesce(p_live_mode,e.live_mode)=e.live_mode,
    'terminal_reader_id',e.reader_id,'event_id',e.event_id,'slug',coalesce(e.slug,e.event_id::text),'event_name',v.nombre_carrera)
    from actv_payments.events e join public.eventos v on v.id=e.event_id
    left join actv_payments.accounts a on a.organizer_id=e.organizer_id and a.live_mode=coalesce(p_live_mode,e.live_mode)
    where e.event_id=p_event_id);
end $function$;

CREATE OR REPLACE FUNCTION public.actv_set_account(p_operator uuid, p_event_id uuid, p_account_id text, p_live_mode boolean, p_ready boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_organizer uuid;
  v_mode boolean;
begin
  perform public.actv_organizer(p_operator,p_event_id);
  select organizer_id,live_mode into strict v_organizer,v_mode
    from actv_payments.events where event_id=p_event_id for update;
  perform actv_payments.require_payment_owner(p_operator,v_organizer);
  if (public.actv_organizer(p_operator,p_event_id)->>'provider') is distinct from 'stripe' then
    raise insufficient_privilege;
  end if;
  if v_mode is distinct from p_live_mode then
    raise exception 'El evento pertenece a otro entorno de pago' using errcode='23514';
  end if;
  insert into actv_payments.accounts(organizer_id,live_mode,account_id,ready)
    values(v_organizer,p_live_mode,p_account_id,p_ready)
  on conflict(organizer_id,live_mode) do update set ready=excluded.ready
    where accounts.account_id=excluded.account_id;
  if not found then raise exception 'La cuenta del organizador ya está asignada'; end if;
  return public.actv_organizer(p_operator,p_event_id);
end $function$;

CREATE OR REPLACE FUNCTION actv_payments.write_race(p_event_id uuid, p_values jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare e public.eventos; c actv_payments.events; v_org uuid; v_org_name text; v_mode boolean; v_sold boolean;
  v_name text; v_date date; v_capacity integer; v_price numeric; v_price2 numeric; v_slug text; v_online boolean; v_before jsonb;
begin
  if auth.uid() is null then raise exception 'Inicia sesión' using errcode='42501'; end if;
  if p_event_id is null or jsonb_typeof(p_values) is distinct from 'object' then
    raise exception 'Datos inválidos' using errcode='22023'; end if;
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
    raise exception 'Solo administración puede configurar terminales' using errcode='42501'; end if;
  if p_values ? 'reader_id' and nullif(p_values->>'reader_id','') is not null and p_values->>'reader_id' !~ '^tmr_[A-Za-z0-9]+$' then
    raise exception 'Terminal inválida' using errcode='22023'; end if;
  select name into v_org_name from actv_payments.organizers where id=v_org;
  v_name:=btrim(p_values->>'name');v_date:=(p_values->>'date')::date;v_capacity:=(p_values->>'capacity')::integer;
  v_price:=(p_values->>'price')::numeric;v_price2:=nullif(p_values->>'price2','')::numeric;
  v_slug:=nullif(btrim(p_values->>'slug'),'');v_online:=(p_values->>'online_enabled')::boolean;
  if jsonb_typeof(p_values->'live_mode') is distinct from 'boolean' or jsonb_typeof(p_values->'online_enabled') is distinct from 'boolean'
    then raise exception 'Selecciona el entorno y la publicación' using errcode='22023'; end if;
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
    raise exception 'La edición ya tiene obligaciones; conserva nombre, fecha, dirección y entorno' using errcode='23514'; end if;
  if v_capacity<actv_payments.used(p_event_id) then raise exception 'El cupo no cubre las obligaciones existentes' using errcode='23514'; end if;
  if v_online and not coalesce(c.online_enabled,false) and c.online_provider is null
    and exists(select from actv_payments.payment_owner_history w where w.organizer_id=v_org) then
    raise exception 'El propietario debe elegir el proveedor de la carrera' using errcode='23514';
  end if;
  if v_mode is distinct from c.live_mode and v_mode and c.online_provider='mercadopago' then
    raise exception 'Proveedor de prueba' using errcode='23514';
  end if;
  if v_online and (v_price<10 or (v_price2 is not null and v_price2<10)
    or not exists(select 1 from actv_payments.accounts where organizer_id=v_org and live_mode=v_mode and ready))
    then raise exception 'Conecta y verifica la cuenta del entorno antes de publicar' using errcode='23514'; end if;
  if e.id is null then
    if coalesce((p_values->>'folio_start')::integer,1) not between 1 and 99999999 then raise exception 'Folio inicial inválido' using errcode='22023'; end if;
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
end $function$;

CREATE OR REPLACE FUNCTION public.actv_mp_organizer_status(p_event_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_result jsonb;
begin
  if not exists(select 1 from actv_payments.events e where e.event_id=p_event_id
      and actv_payments.is_payment_owner(auth.uid(),e.organizer_id)) then
    raise exception 'Organizador no autorizado' using errcode='42501'; end if;
  select jsonb_build_object('provider',e.online_provider,'ready',coalesce(a.ready,false)
      and c.organizer_id is not null and not c.needs_reauthorization,'online_enabled',e.mercadopago_enabled,
      'collector_id',a.collector_id,'live_mode',e.live_mode)
    into v_result from actv_payments.events e join actv_payments.organizers o on o.id=e.organizer_id
    left join actv_payments.mercadopago_accounts a on a.organizer_id=e.organizer_id and a.live_mode=e.live_mode
    left join actv_payments.mercadopago_credentials c on c.organizer_id=e.organizer_id and c.live_mode=e.live_mode
    where e.event_id=p_event_id;
  return v_result;
end $function$;

CREATE OR REPLACE FUNCTION public.actv_mp_configure_event(p_event_id uuid, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s jsonb;
begin
  if not exists(select from actv_payments.events e where e.event_id=p_event_id
    and actv_payments.can_manage(auth.uid(),e.organizer_id)) then raise insufficient_privilege; end if;
  perform from public.eventos where id=p_event_id for update;
  perform from actv_payments.events where event_id=p_event_id for update;
  s:=public.actv_organizer_payment_status(p_event_id);
  if (s->>'live_mode')::boolean or (p_enabled and
      (s->>'provider' is distinct from 'mercadopago' or not (s->>'ready')::boolean)) then
    raise exception 'Conexión de prueba no disponible' using errcode='23514'; end if;
  update actv_payments.events set mercadopago_enabled=p_enabled where event_id=p_event_id;
  return public.actv_organizer_payment_status(p_event_id);
end $function$;

CREATE OR REPLACE FUNCTION public.actv_mp_oauth_begin(p_operator uuid, p_event_id uuid, p_live_mode boolean, p_state_hash text, p_browser_hash text, p_verifier_ciphertext text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_organizer uuid; v_generation uuid:=gen_random_uuid();
begin
  select e.organizer_id into v_organizer from actv_payments.events e
    join actv_payments.organizers o on o.id=e.organizer_id
    where e.event_id=p_event_id and e.live_mode=p_live_mode
      and not e.live_mode and e.online_provider='mercadopago'
      and actv_payments.is_payment_owner(p_operator,e.organizer_id) for share of e;
  if v_organizer is null then raise exception 'Organizador no autorizado' using errcode='42501'; end if;
  perform actv_payments.require_payment_owner(p_operator,v_organizer);
  update actv_payments.organizers set mp_link_event=p_event_id,mercadopago_oauth_generation=v_generation where id=v_organizer;
  delete from actv_payments.mercadopago_oauth_states where expires_at <= now();
  delete from actv_payments.mercadopago_oauth_states where organizer_id=v_organizer and live_mode=p_live_mode;
  insert into actv_payments.mercadopago_oauth_states
    (state_hash,browser_hash,organizer_id,event_id,operator_id,generation,live_mode,verifier_ciphertext)
    values(p_state_hash,p_browser_hash,v_organizer,p_event_id,p_operator,v_generation,p_live_mode,p_verifier_ciphertext);
end $function$;

CREATE OR REPLACE FUNCTION public.actv_mp_oauth_consume(p_state_hash text, p_browser_hash text, p_live_mode boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_state actv_payments.mercadopago_oauth_states;
begin
  delete from actv_payments.mercadopago_oauth_states
    where state_hash=p_state_hash and browser_hash=p_browser_hash and live_mode=p_live_mode and expires_at>now()
    returning * into v_state;
  if v_state.state_hash is null then return null; end if;
  -- Revoked membership or a changed provider invalidates an outstanding link.
  if not exists (select 1 from actv_payments.events e join actv_payments.organizers o on o.id=e.organizer_id
      where e.event_id=v_state.event_id and e.organizer_id=v_state.organizer_id and e.live_mode=v_state.live_mode
      and not e.live_mode and e.online_provider='mercadopago'
      and o.mp_link_event=e.event_id and o.mercadopago_oauth_generation=v_state.generation
      and actv_payments.is_payment_owner(v_state.operator_id,v_state.organizer_id)) then return null; end if;
  return jsonb_build_object('organizer_id',v_state.organizer_id,'event_id',v_state.event_id,
    'operator_id',v_state.operator_id,'generation',v_state.generation,'live_mode',v_state.live_mode,'verifier_ciphertext',v_state.verifier_ciphertext);
end $function$;

CREATE OR REPLACE FUNCTION public.actv_mp_oauth_save(p_operator uuid, p_event_id uuid, p_organizer uuid, p_generation uuid, p_live_mode boolean, p_collector text, p_public_key text, p_access text, p_refresh text, p_expires_at timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform from actv_payments.events where event_id=p_event_id for share;
  perform 1 from actv_payments.events e join actv_payments.organizers o on o.id=e.organizer_id
      where e.event_id=p_event_id and e.organizer_id=p_organizer and e.live_mode=p_live_mode
      and o.mp_link_event=e.event_id and o.mercadopago_oauth_generation=p_generation
      and not e.live_mode and e.online_provider='mercadopago' and actv_payments.is_payment_owner(p_operator,p_organizer)
      for update of o;
  if not found or p_expires_at <= now()+interval '5 minutes' then
    raise exception 'Conexión no autorizada o vencida' using errcode='42501'; end if;
  perform actv_payments.require_payment_owner(p_operator,p_organizer);
  update actv_payments.organizers set mp_link_event=null,mercadopago_oauth_generation=null where id=p_organizer;
  insert into actv_payments.mercadopago_accounts(organizer_id,live_mode,collector_id,ready)
    values(p_organizer,p_live_mode,p_collector,true)
    on conflict(organizer_id,live_mode) do update set ready=true
      where mercadopago_accounts.collector_id=excluded.collector_id;
  if not found then raise exception 'Otra cuenta está vinculada' using errcode='23514'; end if;
  insert into actv_payments.mercadopago_credentials
    (organizer_id,live_mode,collector_id,public_key,access_ciphertext,refresh_ciphertext,expires_at)
    values(p_organizer,p_live_mode,p_collector,p_public_key,p_access,p_refresh,p_expires_at)
    on conflict(organizer_id,live_mode) do update set public_key=excluded.public_key,
      access_ciphertext=excluded.access_ciphertext,refresh_ciphertext=excluded.refresh_ciphertext,
      expires_at=excluded.expires_at,refresh_claim=null,refresh_started=null,needs_reauthorization=false
    where mercadopago_credentials.collector_id=excluded.collector_id;
  if not found then raise exception 'Otra cuenta está vinculada' using errcode='23514'; end if;
end $function$;

notify pgrst,'reload schema';
commit;
