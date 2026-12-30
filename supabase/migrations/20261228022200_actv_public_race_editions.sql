begin;

-- Membership records publication independently from date, capacity and payment availability.
-- Deactivating an edition or transferring its mode/organizer withdraws its old publication.
create table actv_payments.public_edition_history (
  event_id uuid primary key references actv_payments.events(event_id) on delete cascade,
  live_mode boolean not null
);
alter table actv_payments.public_edition_history enable row level security;
revoke all on actv_payments.public_edition_history from public, anon, authenticated, service_role;

create function actv_payments.record_publishable_editions(p_event uuid,p_organizer uuid,p_mode boolean)
returns void language sql volatile security definer set search_path='' as $$
  insert into actv_payments.public_edition_history(event_id,live_mode)
    select c.event_id,c.live_mode from actv_payments.events c
    where (p_event is null or c.event_id=p_event) and (p_organizer is null or c.organizer_id=p_organizer)
      and (p_mode is null or c.live_mode=p_mode) and (c.online_enabled or c.mercadopago_enabled)
      and not exists(select from actv_payments.public_edition_history h where h.event_id=c.event_id)
      and actv_payments.catalog_without_pilot_gate(c.event_id,null) is not null
    order by c.event_id on conflict do nothing
$$;

create function actv_payments.sync_public_edition() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='eventos' then
    if not new.activo then
      delete from actv_payments.public_edition_history where event_id=new.id;
    else
      perform actv_payments.record_publishable_editions(new.id,null,null);
    end if;
  elsif tg_table_name='events' then
    if tg_op='UPDATE' and (new.live_mode is distinct from old.live_mode or new.organizer_id is distinct from old.organizer_id) then
      delete from actv_payments.public_edition_history where event_id=new.event_id;
    end if;
    perform actv_payments.record_publishable_editions(new.event_id,null,null);
  elsif tg_table_name='organizers' then
    perform actv_payments.record_publishable_editions(null,new.id,null);
  elsif new.ready then
    perform actv_payments.record_publishable_editions(null,new.organizer_id,new.live_mode);
  end if;
  return null;
end $$;
revoke all on function actv_payments.record_publishable_editions(uuid,uuid,boolean),actv_payments.sync_public_edition() from public,anon,authenticated,service_role;

create trigger sync_edition_event after insert or update of activo,fecha,nombre_precio_1,precio_1,nombre_precio_2,precio_2
  on public.eventos for each row execute function actv_payments.sync_public_edition();
create trigger sync_edition_config after insert or update of live_mode,organizer_id,online_enabled,mercadopago_enabled,live_commission_enabled
  on actv_payments.events for each row execute function actv_payments.sync_public_edition();
create trigger sync_edition_stripe after insert or update of ready
  on actv_payments.accounts for each row execute function actv_payments.sync_public_edition();
create trigger sync_edition_mp after insert or update of ready
  on actv_payments.mercadopago_accounts for each row execute function actv_payments.sync_public_edition();
create trigger sync_edition_preference after update of payment_provider_preference
  on actv_payments.organizers for each row execute function actv_payments.sync_public_edition();

select actv_payments.record_publishable_editions(null,null,null);

create function public.actv_public_community_edition_exists(p_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from public.actv_community_events where id=p_id and published)
$$;

create function public.actv_public_event_edition(p_event_id uuid,p_live_mode boolean default false)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when h.event_id is not null and race.activo and actv_payments.pilot_online_allowed(config.event_id,config.live_mode)
    then jsonb_build_object('event_id',race.id,'name',race.nombre_carrera,'date',race.fecha,'community_id',parent.id,
      'distance',race.distancia,'venue',logistics.venue,'start_time',left(logistics.start_time::text,5),
      'pickup_details',logistics.pickup_details,'phase',coalesce(lifecycle.phase,'scheduled'),'public_message',lifecycle.public_message)
    when parent.id is not null then jsonb_build_object('event_id',race.id,'name',parent.name,'date',parent.event_date,'community_id',parent.id) end
  from actv_payments.events config join public.eventos race on race.id=config.event_id
  left join actv_payments.public_edition_history h on h.event_id=config.event_id and h.live_mode=config.live_mode
  left join actv_payments.race_logistics logistics on logistics.event_id=config.event_id
  left join actv_payments.event_lifecycle lifecycle on lifecycle.event_id=config.event_id
  left join lateral (
    select e.id,e.name,e.event_date from public.actv_community_event_registration_options o
    join public.actv_community_events e on e.id=o.community_event_id
    where o.event_id=config.event_id and e.published and e.event_date=race.fecha
    order by e.id limit 1
  ) parent on true
  where config.event_id=p_event_id and config.live_mode=p_live_mode
$$;

revoke all on function public.actv_public_community_edition_exists(uuid),public.actv_public_event_edition(uuid,boolean) from public,anon,authenticated;
grant execute on function public.actv_public_community_edition_exists(uuid),public.actv_public_event_edition(uuid,boolean) to anon,authenticated;
notify pgrst,'reload schema';
commit;
