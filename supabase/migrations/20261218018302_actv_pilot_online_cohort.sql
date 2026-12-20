begin;

-- Ordinary operation is unchanged until a manager explicitly enables a
-- sandbox pilot cohort. A paused global gate is required to edit the cohort.
create table actv_payments.pilot_online_gate(
  singleton boolean primary key default true check(singleton),
  enabled boolean not null default false,
  event_ids uuid[] not null default '{}'::uuid[],
  revision integer not null default 0,
  reason text not null default '',
  changed_at timestamptz not null default now(),
  changed_by uuid
);
insert into actv_payments.pilot_online_gate default values;
create table actv_payments.pilot_online_gate_history(
  revision integer primary key,
  enabled boolean not null,
  event_ids uuid[] not null,
  reason text not null,
  actor uuid not null,
  changed_at timestamptz not null default clock_timestamp()
);
alter table actv_payments.pilot_online_gate enable row level security;
alter table actv_payments.pilot_online_gate_history enable row level security;
revoke all on actv_payments.pilot_online_gate,actv_payments.pilot_online_gate_history from public,anon,authenticated,service_role;

create function actv_payments.pilot_online_allowed(p_event uuid,p_live_mode boolean)
returns boolean language sql stable security definer set search_path='' as $$
  select not enabled or (not p_live_mode and p_event=any(event_ids))
  from actv_payments.pilot_online_gate where singleton
$$;

create function public.actv_pilot_online_status() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not actv_payments.is_manager(auth.uid()) then raise insufficient_privilege; end if;
  select jsonb_build_object('enabled',g.enabled,'revision',g.revision,'reason',g.reason,
    'races',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'name',e.nombre_carrera,'date',e.fecha)
      order by e.fecha,e.id),'[]'::jsonb) from public.eventos e where e.id=any(g.event_ids)))
  into result from actv_payments.pilot_online_gate g where singleton;
  return result;
end $$;

create function public.actv_set_pilot_online_gate(p_revision integer,p_enabled boolean,p_event_ids uuid[],p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare current_gate actv_payments.pilot_online_gate;
begin
  perform pg_advisory_xact_lock(20261126,12100);
  if not actv_payments.is_manager(auth.uid()) then raise insufficient_privilege; end if;
  if p_revision is null or p_enabled is null or p_event_ids is null or cardinality(p_event_ids)>2
    or p_reason is null or length(btrim(p_reason)) not between 5 and 500
    or cardinality(p_event_ids)<>(select count(distinct id) from unnest(p_event_ids) id) then
    raise exception 'Selecciona hasta dos carreras de prueba e indica el motivo' using errcode='22023'; end if;
  perform from actv_payments.sales_control where singleton and paused for share;
  if not found then raise exception 'Pausa las ventas antes de editar el piloto' using errcode='23514'; end if;
  select * into strict current_gate from actv_payments.pilot_online_gate where singleton for update;
  if current_gate.revision<>p_revision then raise exception 'El piloto cambió; vuelve a consultarlo' using errcode='PT409'; end if;
  if exists(select from unnest(p_event_ids) id where not exists(
    select from actv_payments.events c where c.event_id=id and not c.live_mode)) then
    raise exception 'El piloto solo admite carreras configuradas en pruebas' using errcode='22023'; end if;
  update actv_payments.pilot_online_gate set enabled=p_enabled,event_ids=p_event_ids,
    revision=p_revision+1,reason=btrim(p_reason),changed_by=auth.uid(),changed_at=clock_timestamp() where singleton;
  insert into actv_payments.pilot_online_gate_history(revision,enabled,event_ids,reason,actor)
  values(p_revision+1,p_enabled,p_event_ids,btrim(p_reason),auth.uid());
  return public.actv_pilot_online_status();
end $$;

-- Reuse the shared provider/catalog entry point for all public purchasing
-- links, leaving independently published community events and history intact.
alter function actv_payments.catalog_before_registration_snapshots(uuid,text) rename to catalog_without_pilot_gate;
create function actv_payments.catalog_before_registration_snapshots(p_event_id uuid default null,p_slug text default null)
returns jsonb language sql stable security definer set search_path='' as $$
  select catalog.value from actv_payments.catalog_without_pilot_gate(p_event_id,p_slug) catalog(value)
  join actv_payments.events c on c.event_id=(catalog.value->>'event_id')::uuid
  where actv_payments.pilot_online_allowed(c.event_id,c.live_mode)
$$;

-- Lock the enrollment revision on each new online reservation or attempt.
-- Existing authorized recovery and settlement never reenter this guard.
create function actv_payments.assert_pilot_online(p_event_id uuid,p_live_mode boolean) returns void
language plpgsql security definer set search_path='' as $$
declare gate actv_payments.pilot_online_gate;
begin
  select * into strict gate from actv_payments.pilot_online_gate where singleton for share;
  if gate.enabled and (p_live_mode or not p_event_id=any(gate.event_ids)) then
    raise exception 'Inscripción no habilitada para el piloto' using errcode='23514'; end if;
end $$;
create function actv_payments.guard_pilot_online_order() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.channel='online' then
    if tg_op='INSERT' then perform actv_payments.assert_pilot_online(new.event_id,new.live_mode);
    elsif old.mercadopago_claim_id is null and new.mercadopago_claim_id is not null then
      perform actv_payments.assert_pilot_online(new.event_id,new.live_mode);
    end if;
  end if;
  return new;
end $$;
create trigger actv_guard_pilot_online_order before insert or update of mercadopago_claim_id on actv_payments.orders
for each row execute function actv_payments.guard_pilot_online_order();

create function actv_payments.guard_pilot_online_attempt() returns trigger
language plpgsql security definer set search_path='' as $$
declare o actv_payments.orders;
begin
  select * into strict o from actv_payments.orders where id=new.order_id;
  if o.channel='online' then perform actv_payments.assert_pilot_online(o.event_id,o.live_mode); end if;
  return new;
end $$;
create trigger actv_guard_pilot_online_attempt before insert on actv_payments.provider_attempts
for each row execute function actv_payments.guard_pilot_online_attempt();
create trigger actv_guard_pilot_mp_attempt before insert on actv_payments.mercadopago_attempts
for each row execute function actv_payments.guard_pilot_online_attempt();

revoke all on function actv_payments.pilot_online_allowed(uuid,boolean),actv_payments.assert_pilot_online(uuid,boolean),
  actv_payments.guard_pilot_online_order(),actv_payments.guard_pilot_online_attempt(),
  actv_payments.catalog_before_registration_snapshots(uuid,text),actv_payments.catalog_without_pilot_gate(uuid,text),
  public.actv_pilot_online_status(),public.actv_set_pilot_online_gate(integer,boolean,uuid[],text)
  from public,anon,authenticated,service_role;
grant execute on function public.actv_pilot_online_status(),public.actv_set_pilot_online_gate(integer,boolean,uuid[],text) to authenticated;
notify pgrst,'reload schema';
commit;
