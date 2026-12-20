begin;

-- A connection belongs to an organizer, but a change must account for every
-- active race that currently offers registration under that connection.
create function actv_payments.provider_change_impact(p_organizer uuid,p_provider text)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'name',e.nombre_carrera,
    'date',e.fecha,'live_mode',c.live_mode) order by e.fecha,e.id),'[]'::jsonb)
  from actv_payments.events c join public.eventos e on e.id=c.event_id
  join actv_payments.organizers o on o.id=c.organizer_id
  left join actv_payments.accounts a on a.organizer_id=c.organizer_id and a.live_mode=c.live_mode
  left join actv_payments.mercadopago_accounts m on m.organizer_id=c.organizer_id and m.live_mode=c.live_mode
  left join actv_payments.event_lifecycle l on l.event_id=c.event_id
  cross join lateral (select c.online_enabled and coalesce(a.ready,false) as stripe,
    not c.live_mode and c.mercadopago_enabled and coalesce(m.ready,false) as mp) available
  where c.organizer_id=p_organizer and e.activo and e.fecha>=(now() at time zone 'America/Matamoros')::date
    and not coalesce(l.sales_paused,false)
    and ((available.stripe and (o.payment_provider_preference is null or o.payment_provider_preference='stripe'))
      or (available.mp and (o.payment_provider_preference is null or o.payment_provider_preference='mercadopago')))
    and not (case p_provider when 'stripe' then available.stripe else available.mp end)
$$;

create function public.actv_preview_organizer_payment_provider(p_event_id uuid,p_provider text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_organizer uuid; v_previous text;
begin
  if p_provider is null or p_provider not in ('stripe','mercadopago') then
    raise exception 'Proveedor no válido' using errcode='22023'; end if;
  select e.organizer_id,o.payment_provider_preference into v_organizer,v_previous
    from actv_payments.events e join actv_payments.organizers o on o.id=e.organizer_id where e.event_id=p_event_id;
  if v_organizer is null or not actv_payments.can_manage(auth.uid(),v_organizer) then
    raise exception 'Organizador no autorizado' using errcode='42501'; end if;
  return jsonb_build_object('provider',v_previous,'affected_races',actv_payments.provider_change_impact(v_organizer,p_provider));
end $$;

create table actv_payments.organizer_provider_change_audit(
  id bigint generated always as identity primary key,
  organizer_id uuid not null references actv_payments.organizers,
  event_id uuid not null references actv_payments.events,
  actor uuid not null,
  previous_provider text,
  selected_provider text not null,
  affected_races jsonb not null,
  changed_at timestamptz not null default clock_timestamp()
);
alter table actv_payments.organizer_provider_change_audit enable row level security;
revoke all on actv_payments.organizer_provider_change_audit from public,anon,authenticated,service_role;

create function public.actv_set_organizer_payment_provider_guarded(p_event_id uuid,p_provider text,
  p_expected_provider text,p_confirm_unavailable uuid[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_organizer uuid; v_previous text; v_impact jsonb; v_expected uuid[]; v_confirmed uuid[];
begin
  if p_provider is null or p_provider not in ('stripe','mercadopago') then
    raise exception 'Proveedor no válido' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(20261126,12100);
  select organizer_id into v_organizer from actv_payments.events where event_id=p_event_id;
  if v_organizer is null or not actv_payments.can_manage(auth.uid(),v_organizer) then
    raise exception 'Organizador no autorizado' using errcode='42501'; end if;
  -- Allocation locks event then organizer; retain that order. The configuration
  -- rows also serialize toggles that could otherwise invalidate the preview.
  perform from public.eventos e join actv_payments.events c on c.event_id=e.id
    where c.organizer_id=v_organizer order by e.id for update of e;
  perform from actv_payments.events c where c.organizer_id=v_organizer order by c.event_id for update;
  select payment_provider_preference into v_previous from actv_payments.organizers where id=v_organizer for update;
  if v_previous is distinct from p_expected_provider then
    raise exception 'El proveedor cambió. Revisa el impacto nuevamente.' using errcode='PT409'; end if;
  v_impact:=actv_payments.provider_change_impact(v_organizer,p_provider);
  select coalesce(array_agg((x->>'id')::uuid order by (x->>'id')::uuid),'{}'::uuid[])
    into v_expected from jsonb_array_elements(v_impact) x;
  select coalesce(array_agg(id order by id),'{}'::uuid[]) into v_confirmed from unnest(p_confirm_unavailable) id;
  if p_confirm_unavailable is null or v_expected is distinct from v_confirmed then
    raise exception 'Revisa las carreras que perderán inscripción antes de cambiar el proveedor' using errcode='PT409'; end if;
  if v_previous is distinct from p_provider then
    update actv_payments.organizers set payment_provider_preference=p_provider where id=v_organizer;
    insert into actv_payments.organizer_provider_change_audit
      (organizer_id,event_id,actor,previous_provider,selected_provider,affected_races)
    values (v_organizer,p_event_id,auth.uid(),v_previous,p_provider,v_impact);
  end if;
  return jsonb_build_object('organizer_id',v_organizer,'provider',p_provider,'affected_races',v_impact);
end $$;

-- Old clients can switch harmlessly; they cannot silently disable other races.
create or replace function public.actv_set_organizer_payment_provider(p_event_id uuid,p_provider text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_preview jsonb;
begin
  v_preview:=public.actv_preview_organizer_payment_provider(p_event_id,p_provider);
  return public.actv_set_organizer_payment_provider_guarded(p_event_id,p_provider,v_preview->>'provider','{}'::uuid[]);
end $$;

-- A direct configuration RPC cannot open a channel using a stale preference
-- after a provider change. Existing flags and existing orders are retained.
create function actv_payments.guard_provider_publication() returns trigger
language plpgsql security definer set search_path='' as $$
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
  select payment_provider_preference into v_provider from actv_payments.organizers where id=new.organizer_id for share;
  if (v_enable_stripe and v_provider='mercadopago')
    or (v_enable_mp and (v_provider='stripe' or new.live_mode)) then
    raise exception 'El proveedor seleccionado no permite abrir este canal' using errcode='23514'; end if;
  return new;
end $$;
create trigger actv_guard_provider_publication before insert or update of online_enabled,mercadopago_enabled on actv_payments.events
for each row execute function actv_payments.guard_provider_publication();

revoke all on function actv_payments.guard_provider_publication() from public,anon,authenticated,service_role;
revoke all on function actv_payments.provider_change_impact(uuid,text) from public,anon,authenticated,service_role;
revoke all on function public.actv_preview_organizer_payment_provider(uuid,text),
  public.actv_set_organizer_payment_provider_guarded(uuid,text,text,uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.actv_preview_organizer_payment_provider(uuid,text),
  public.actv_set_organizer_payment_provider_guarded(uuid,text,text,uuid[]) to authenticated;

notify pgrst,'reload schema';
commit;
