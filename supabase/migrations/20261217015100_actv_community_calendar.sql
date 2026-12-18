begin;

create table public.actv_community_events (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 180),
  event_date date not null check (event_date between '2000-01-01' and '2100-12-31'),
  organizer text check (length(organizer) <= 140),
  venue text check (length(venue) <= 180),
  distance text check (length(distance) <= 80),
  status text not null default 'scheduled' check (status in ('scheduled', 'tentative', 'postponed', 'cancelled')),
  published boolean not null default false,
  flyer_path text unique check (flyer_path ~ '^[a-f0-9-]{36}\.(jpg|png|webp)$'),
  linked_event_id uuid unique references public.eventos(id) on delete set null,
  revision integer not null default 1
);

alter table public.actv_community_events enable row level security;
revoke all on public.actv_community_events from public, anon, authenticated;
grant select, insert, update on public.actv_community_events to authenticated;
create policy community_events_manage on public.actv_community_events to authenticated
  using ((select public.actv_is_payment_manager()))
  with check ((select public.actv_is_payment_manager()));

create function public.actv_community_event_revision() returns trigger
language plpgsql set search_path='' as $$
begin
  new.revision := old.revision + 1;
  return new;
end;
$$;
revoke all on function public.actv_community_event_revision() from public, anon, authenticated;
create trigger community_event_revision before update on public.actv_community_events
  for each row execute function public.actv_community_event_revision();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('calendar-flyers', 'calendar-flyers', false, 5242880, array['image/jpeg', 'image/png', 'image/webp']);

create function public.actv_calendar_flyer_access(p_name text, p_action text) returns boolean
language sql stable security definer set search_path='' as $$
  select case p_action
    when 'read' then public.actv_is_payment_manager() or exists (
      select 1 from public.actv_community_events where published and flyer_path=p_name
    )
    when 'upload' then public.actv_is_payment_manager() and p_name ~ '^[a-f0-9-]{36}\.(jpg|png|webp)$'
    when 'remove' then public.actv_is_payment_manager() and not exists (
      select 1 from public.actv_community_events where flyer_path=p_name
    )
    else false
  end
$$;
revoke all on function public.actv_calendar_flyer_access(text,text) from public, anon, authenticated;
grant execute on function public.actv_calendar_flyer_access(text,text) to anon, authenticated;

create policy calendar_flyer_read on storage.objects for select to anon, authenticated
  using (bucket_id='calendar-flyers' and public.actv_calendar_flyer_access(name,'read'));
create policy calendar_flyer_upload on storage.objects for insert to authenticated
  with check (bucket_id='calendar-flyers' and public.actv_calendar_flyer_access(name,'upload'));
create policy calendar_flyer_remove on storage.objects for delete to authenticated
  using (bucket_id='calendar-flyers' and public.actv_calendar_flyer_access(name,'remove'));

-- Constrain this bucket even if the legacy project has permissive storage policies.
create policy calendar_flyer_read_guard on storage.objects as restrictive for select to public
  using (bucket_id<>'calendar-flyers' or public.actv_calendar_flyer_access(name,'read'));
create policy calendar_flyer_upload_guard on storage.objects as restrictive for insert to public
  with check (bucket_id<>'calendar-flyers' or public.actv_calendar_flyer_access(name,'upload'));
create policy calendar_flyer_remove_guard on storage.objects as restrictive for delete to public
  using (bucket_id<>'calendar-flyers' or public.actv_calendar_flyer_access(name,'remove'));
create policy calendar_flyer_no_replace on storage.objects as restrictive for update to public
  using (bucket_id<>'calendar-flyers') with check (bucket_id<>'calendar-flyers');

create function public.actv_public_community_calendar(p_live_mode boolean default false) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', entry.id, 'name', entry.name, 'event_date', entry.event_date,
    'organizer', entry.organizer, 'venue', entry.venue, 'distance', entry.distance,
    'status', entry.status, 'flyer_path', entry.flyer_path, 'linked_event_id', config.event_id,
    'checkout_slug', case when entry.status='scheduled' and event.fecha=entry.event_date
      and coalesce(lifecycle.phase,'scheduled')='scheduled' and not coalesce(lifecycle.sales_paused,false)
      and (catalog.value->>'available')::integer>0 then catalog.value->>'slug' end
  ) order by entry.event_date, entry.name, entry.id), '[]'::jsonb)
  from public.actv_community_events entry
  left join actv_payments.events config on config.event_id=entry.linked_event_id and config.live_mode=p_live_mode
  left join public.eventos event on event.id=config.event_id
  left join actv_payments.event_lifecycle lifecycle on lifecycle.event_id=config.event_id
  left join lateral actv_payments.catalog_before_lifecycle(config.event_id, null) catalog(value)
    on config.event_id is not null
  where entry.published
$$;
revoke all on function public.actv_public_community_calendar(boolean) from public, anon, authenticated;
grant execute on function public.actv_public_community_calendar(boolean) to anon, authenticated;


-- Transcribed from the user-provided 2027 Matamoros flyer. Entries start without any payment link.
insert into public.actv_community_events (name, event_date, status, published) values
  ('Primer Reto', '2027-01-03', 'scheduled', true),
  ('Medio Maratón Matamoros', '2027-01-31', 'scheduled', true),
  ('Duatlón Matamoros', '2027-02-07', 'scheduled', true),
  ('Habaneros 15K', '2027-02-21', 'scheduled', true),
  ('Bennigan’s 5K', '2027-03-14', 'scheduled', true),
  ('Roadrunners 15K', '2027-03-21', 'scheduled', true),
  ('Atleta Playero 5K (Viernes Santo)', '2027-03-26', 'scheduled', true),
  ('TTR Médanos', '2027-04-10', 'scheduled', true),
  ('Kilómetros que construyen: Corazones Azules 5K', '2027-04-11', 'scheduled', true),
  ('Facultad de Medicina UAT 5K', '2027-04-18', 'scheduled', true),
  ('Kemet (cerrada) 5K', '2027-04-24', 'scheduled', true),
  ('Super Xhab Matamoros 10K', '2027-04-25', 'scheduled', true),
  ('Autismo: Un Mundo Contigo', '2027-05-02', 'scheduled', true),
  ('Kemet (fecha alternativa)', '2027-05-08', 'tentative', true),
  ('Backyards Femenil', '2027-05-08', 'tentative', true),
  ('Carrera del Día del Maestro', '2027-05-15', 'scheduled', true),
  ('Somos niños, somos fuertes · Esc. Josefa Ortiz de Domínguez', '2027-05-22', 'scheduled', true),
  ('Colegio de Contadores', '2027-05-23', 'scheduled', true),
  ('CONALEP', '2027-05-29', 'scheduled', true),
  ('Faconsa', '2027-05-30', 'scheduled', true),
  ('Corriendo por una sonrisa', '2027-06-06', 'scheduled', true),
  ('Club de Amigos Ciclistas', '2027-06-06', 'scheduled', true),
  ('Run 4 Fun', '2027-06-13', 'scheduled', true),
  ('Palmas Gym', '2027-06-20', 'scheduled', true),
  ('Catedral', '2027-07-04', 'scheduled', true),
  ('Charlie Gym', '2027-07-11', 'scheduled', true),
  ('Insanity', '2027-07-18', 'scheduled', true),
  ('Club Rotaract Alianza Fronteriza', '2027-07-25', 'scheduled', true),
  ('Aguas El Duque', '2027-08-01', 'scheduled', true),
  ('Social Run Agua Purificada Blanquita (nocturna)', '2027-08-07', 'scheduled', true),
  ('Emprendedores con Causa', '2027-08-08', 'scheduled', true),
  ('Olimpia Hybrid Race 10K (tarde)', '2027-08-14', 'scheduled', true),
  ('Farmacias San Judas 6K', '2027-08-15', 'scheduled', true),
  ('Grupo Comborsa', '2027-08-22', 'scheduled', true),
  ('Imparables Running Club', '2027-08-28', 'scheduled', true),
  ('Triatlón Playa Bagdad', '2027-08-29', 'scheduled', true),
  ('Cruz Roja', '2027-09-05', 'scheduled', true),
  ('Ciclismo', '2027-09-05', 'scheduled', true),
  ('Rotaract', '2027-09-12', 'scheduled', true),
  ('Cárdenas Team', '2027-09-19', 'scheduled', true),
  ('Lobos Runners', '2027-09-26', 'scheduled', true),
  ('Facultad de Medicina UAT · Corre con Actitud 5K', '2027-10-10', 'scheduled', true),
  ('Ciclismo', '2027-10-10', 'scheduled', true),
  ('Colegio Villa Freinet', '2027-10-16', 'scheduled', true),
  ('SITPME', '2027-10-17', 'tentative', true),
  ('Universidad Nuevo Santander', '2027-10-23', 'scheduled', true),
  ('Tecnológico de Matamoros', '2027-10-24', 'scheduled', true),
  ('Esc. Prim. Esperanza Luna', '2027-10-29', 'scheduled', true),
  ('Esc. Prim. La Corregidora', '2027-10-29', 'scheduled', true),
  ('Los Elegidos del Mictlán', '2027-10-31', 'scheduled', true),
  ('Tortugas 5K', '2027-11-07', 'scheduled', true),
  ('Gacelas Running MX', '2027-11-14', 'scheduled', true),
  ('Luchadores · Gran Carrera por la Economía UCEN', '2027-11-14', 'tentative', true),
  ('Backyards Matamoros TTR', '2027-11-20', 'scheduled', true),
  ('Maratón Municipio Matamoros', '2027-11-28', 'scheduled', true),
  ('Esc. Prim. Esperanza Luna', '2027-12-03', 'scheduled', true),
  ('Run y Rave', '2027-12-04', 'scheduled', true),
  ('Habaneros 5K', '2027-12-05', 'scheduled', true),
  ('Carrera Guadalupana', '2027-12-12', 'scheduled', true),
  ('La Barra Sushi', '2027-12-12', 'scheduled', true),
  ('Cruz Verde', '2027-12-18', 'tentative', true),
  ('Barbie Run Matamoros', '2027-12-19', 'scheduled', true),
  ('Batalla Final Sportprint', '2027-12-26', 'scheduled', true);

commit;
