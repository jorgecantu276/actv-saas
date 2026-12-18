begin;

-- Community publication and independently managed registration records have
-- different identities. One PDV event is explicitly linked to at most one
-- community listing; each event retains its own price, capacity and folios.
create table public.actv_community_event_registration_options (
  community_event_id uuid not null references public.actv_community_events(id) on delete cascade,
  event_id uuid not null unique references public.eventos(id) on delete cascade,
  position integer not null check (position>0),
  primary key (community_event_id,event_id),
  unique (community_event_id,position)
);
alter table public.actv_community_event_registration_options enable row level security;
revoke all on public.actv_community_event_registration_options from public,anon,authenticated;
grant select on public.actv_community_event_registration_options to authenticated;
create policy community_registration_options_read on public.actv_community_event_registration_options for select to authenticated
  using ((select public.actv_is_payment_manager()));
insert into public.actv_community_event_registration_options(community_event_id,event_id,position)
  select id,linked_event_id,1 from public.actv_community_events where linked_event_id is not null;

-- Maintain the original single-link writer for existing clients, without
-- allowing it to erase multiple associations it cannot represent. The new
-- save RPC manages the entire relation under the listing's revision lock.
create function public.actv_sync_community_primary_option() returns trigger
language plpgsql security definer set search_path='' as $$
declare first_option uuid; option_count integer;
begin
  if tg_op='UPDATE' then
    if new.linked_event_id is not distinct from old.linked_event_id then return new; end if;
    if new.linked_event_id is null and old.linked_event_id is not null
      and not exists(select 1 from public.eventos where id=old.linked_event_id) then
      -- The referenced race was deleted. Its relation cascades independently;
      -- surviving registration choices belong to this same community listing.
      return new;
    end if;
  end if;
  select event_id into first_option from public.actv_community_event_registration_options
    where community_event_id=new.id order by position limit 1;
  if first_option is not distinct from new.linked_event_id then return new; end if;
  select count(*) into option_count from public.actv_community_event_registration_options where community_event_id=new.id;
  if option_count>1 then
    raise exception 'Usa el editor actualizado para modificar las opciones de inscripción' using errcode='55000';
  end if;
  delete from public.actv_community_event_registration_options where community_event_id=new.id;
  if new.linked_event_id is not null then
    insert into public.actv_community_event_registration_options(community_event_id,event_id,position)
      values(new.id,new.linked_event_id,1);
  end if;
  return new;
end $$;
revoke all on function public.actv_sync_community_primary_option() from public,anon,authenticated;
create trigger community_primary_option after insert or update of linked_event_id on public.actv_community_events
  for each row execute function public.actv_sync_community_primary_option();

create function public.actv_save_community_event(p_id uuid,p_expected_revision integer,p_name text,p_event_date date,
  p_organizer text,p_venue text,p_distance text,p_status text,p_published boolean,p_flyer_path text,p_event_ids uuid[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare saved public.actv_community_events; options jsonb;
begin
  if not coalesce(public.actv_is_payment_manager(),false) then raise insufficient_privilege; end if;
  if p_event_ids is null or coalesce(array_ndims(p_event_ids),1)<>1 or coalesce(array_lower(p_event_ids,1),1)<>1
    or exists(select 1 from unnest(p_event_ids) as id where id is null)
    or cardinality(p_event_ids)<>(select count(distinct id) from unnest(p_event_ids) as id)
    or (p_id is null and p_expected_revision is not null)
    or (p_id is not null and (p_expected_revision is null or p_expected_revision<1)) then
    raise exception 'Opciones o revisión inválidas' using errcode='22023';
  end if;
  if p_id is null then
    insert into public.actv_community_events(name,event_date,organizer,venue,distance,status,published,flyer_path,linked_event_id)
      values(p_name,p_event_date,p_organizer,p_venue,p_distance,p_status,p_published,p_flyer_path,p_event_ids[1]) returning * into saved;
    delete from public.actv_community_event_registration_options where community_event_id=saved.id;
    insert into public.actv_community_event_registration_options(community_event_id,event_id,position)
      select saved.id,event_id,ordinality::integer from unnest(p_event_ids) with ordinality as item(event_id,ordinality);
  else
    select * into saved from public.actv_community_events where id=p_id for update;
    if not found or saved.revision<>p_expected_revision then return null; end if;
    delete from public.actv_community_event_registration_options where community_event_id=saved.id;
    insert into public.actv_community_event_registration_options(community_event_id,event_id,position)
      select saved.id,event_id,ordinality::integer from unnest(p_event_ids) with ordinality as item(event_id,ordinality);
    update public.actv_community_events set name=p_name,event_date=p_event_date,organizer=p_organizer,venue=p_venue,
      distance=p_distance,status=p_status,published=p_published,flyer_path=p_flyer_path,linked_event_id=p_event_ids[1]
      where id=p_id returning * into saved;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('event_id',event_id,'position',position) order by position),'[]'::jsonb)
    into options from public.actv_community_event_registration_options where community_event_id=saved.id;
  return to_jsonb(saved)||jsonb_build_object('registration_options',options);
end $$;
revoke all on function public.actv_save_community_event(uuid,integer,text,date,text,text,text,text,boolean,text,uuid[]) from public,anon,authenticated;
grant execute on function public.actv_save_community_event(uuid,integer,text,date,text,text,text,text,boolean,text,uuid[]) to authenticated;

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
      'checkout_slug',case when not actv_payments.new_sales_paused() and entry.status='scheduled' and race.fecha=entry.event_date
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
notify pgrst,'reload schema';
commit;
