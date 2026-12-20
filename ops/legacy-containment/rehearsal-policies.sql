-- Offline legacy POS containment hypothesis. Not a candidate migration or
-- deployable production patch. Run only as part of the rollback fixture.
do $$ begin
  if current_database() <> 'actv_legacy_containment' or
     to_regnamespace('actv_payments') is not null then
    raise exception 'Legacy containment is for the isolated legacy fixture only';
  end if;
end $$;

-- Independent, owner-reviewed staff cohort. Never seed from self-asserted
-- user metadata or automatically trust the old perfiles role column.
create schema actv_legacy_guard;
revoke all on schema actv_legacy_guard from public, anon, authenticated;
grant usage on schema actv_legacy_guard to authenticated;
create table actv_legacy_guard.approved_staff (
  user_id uuid primary key references auth.users(id),
  role text not null check (role in ('Administrador','Moderador','Cajero','PDV ACTV')),
  assigned_events uuid[] not null default '{}',
  active boolean not null default true
);
revoke all on actv_legacy_guard.approved_staff from public, anon, authenticated;
alter table actv_legacy_guard.approved_staff enable row level security;

create function actv_legacy_guard.staff_role() returns text
language sql stable security definer set search_path = '' as $$
  select role from actv_legacy_guard.approved_staff where user_id = auth.uid() and active
$$;
create function actv_legacy_guard.can_event(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from actv_legacy_guard.approved_staff
    where user_id = auth.uid() and active and p_event is not null
    and (role in ('Administrador','PDV ACTV') or p_event = any(assigned_events)))
$$;
revoke all on function actv_legacy_guard.staff_role(),actv_legacy_guard.can_event(uuid) from public, anon, authenticated;
grant execute on function actv_legacy_guard.staff_role(),actv_legacy_guard.can_event(uuid) to authenticated;

-- No automatic staff profile for ordinary public signup. Leave historical
-- profiles and identifiers intact. Emergency staff changes are frozen.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  return new;
end $$;
revoke execute on function public.handle_new_user(),public.limpiar_evidencias_antiguas(),public.borrar_archivo_storage_al_limpiar() from public,anon,authenticated;

-- The deployed baseline grants ALL even on tables with RLS. Remove browser
-- grants first, including TRUNCATE; selectively regrant only operations below.
revoke all on table public.atletas,public.eventos,public.inscripciones,public.perfiles,
  public.clubes,public.clientes,public.cotizaciones,public.servicios,public."Tabla de Atletas"
  from public,anon,authenticated;
revoke all on sequence public.clubes_id_seq,public.cotizaciones_folio_seq from public,anon,authenticated;
-- Club IDs are true identities, allocated by PostgreSQL without a browser
-- sequence grant. The historic quote uses an ordinary nextval default.
-- Keep that existing sequence and gate its default allocation, since RLS
-- evaluates a new row after defaults and cannot prevent raw sequence calls.
create function actv_legacy_guard.allocate_quote_folio() returns integer
language plpgsql security definer volatile set search_path='' as $$
begin
  if actv_legacy_guard.staff_role()='Administrador' or
     current_setting('role',true) in ('postgres','supabase_admin','service_role') or
     (current_setting('role',true)='none' and session_user in ('postgres','supabase_admin','service_role')) then
    return nextval('public.cotizaciones_folio_seq'::regclass)::integer;
  end if;
  raise exception 'Quote allocation requires reviewed admin authority' using errcode='42501';
end $$;
revoke all on function actv_legacy_guard.allocate_quote_folio() from public,anon,authenticated;
grant execute on function actv_legacy_guard.allocate_quote_folio() to authenticated,service_role;
grant usage on schema actv_legacy_guard to service_role;
alter table public.cotizaciones alter column folio set default actv_legacy_guard.allocate_quote_folio();
grant select on public.perfiles to authenticated;
grant select,insert,update,delete on public.atletas,public.eventos,public.inscripciones,
  public.clubes,public.clientes,public.cotizaciones,public.servicios to authenticated;

alter table public.atletas enable row level security;
alter table public.eventos enable row level security;
alter table public.inscripciones enable row level security;
alter table public.perfiles enable row level security;

-- The old app uses the shared directory (every approved staff member) and
-- joins profiles for seller labels. Restrict these to the reviewed cohort.
create policy legacy_guard_profiles_read on public.perfiles for select to authenticated
  using (actv_legacy_guard.staff_role() is not null);
create policy legacy_guard_athletes_read on public.atletas for select to authenticated
  using (actv_legacy_guard.staff_role() is not null);
create policy legacy_guard_athletes_insert on public.atletas for insert to authenticated
  with check (actv_legacy_guard.staff_role() is not null and
    (usuario_id = auth.uid() or (actv_legacy_guard.staff_role()='Administrador' and usuario_id is null)));
create policy legacy_guard_athletes_edit on public.atletas for update to authenticated
  using (actv_legacy_guard.staff_role()='Administrador') with check (actv_legacy_guard.staff_role()='Administrador');
create policy legacy_guard_athletes_delete on public.atletas for delete to authenticated
  using (actv_legacy_guard.staff_role()='Administrador');

create policy legacy_guard_events_read on public.eventos for select to authenticated
  using (actv_legacy_guard.can_event(id));
create policy legacy_guard_events_insert on public.eventos for insert to authenticated
  with check (actv_legacy_guard.staff_role()='Administrador');
create policy legacy_guard_events_edit on public.eventos for update to authenticated
  using (actv_legacy_guard.staff_role() in ('Administrador','Moderador') and actv_legacy_guard.can_event(id))
  with check (actv_legacy_guard.staff_role() in ('Administrador','Moderador') and actv_legacy_guard.can_event(id));
create policy legacy_guard_events_delete on public.eventos for delete to authenticated
  using (actv_legacy_guard.staff_role()='Administrador');

create policy legacy_guard_regs_read on public.inscripciones for select to authenticated
  using (actv_legacy_guard.can_event(evento_id));
create policy legacy_guard_regs_insert on public.inscripciones for insert to authenticated
  with check (actv_legacy_guard.can_event(evento_id) and
    (actv_legacy_guard.staff_role()='Administrador' or
      (usuario_id=auth.uid() and metodo_pago='efectivo' and not coalesce(kit_entregado,false) and foto_evidencia is null)));
create policy legacy_guard_regs_update on public.inscripciones for update to authenticated
  using (actv_legacy_guard.staff_role() in ('Administrador','Moderador') and actv_legacy_guard.can_event(evento_id))
  with check (actv_legacy_guard.staff_role() in ('Administrador','Moderador') and actv_legacy_guard.can_event(evento_id));
create policy legacy_guard_regs_delete on public.inscripciones for delete to authenticated
  using (actv_legacy_guard.staff_role()='Administrador');

-- RLS alone cannot restrict changed columns. The old moderator writes just
-- kit_entregado and foto_evidencia; the administrator retains report edits.
create function actv_legacy_guard.guard_registration_edit() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user='authenticated' and actv_legacy_guard.staff_role()='Moderador' then
    if to_jsonb(new)-'kit_entregado'-'foto_evidencia' is distinct from to_jsonb(old)-'kit_entregado'-'foto_evidencia'
      or new.kit_entregado is distinct from true or old.kit_entregado is true
      or new.foto_evidencia is null or btrim(new.foto_evidencia)='' then
      raise exception 'Moderator may confirm one pending kit only' using errcode='42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function actv_legacy_guard.guard_registration_edit() from public,anon,authenticated;
create trigger legacy_guard_registration_edit before update on public.inscripciones
  for each row execute function actv_legacy_guard.guard_registration_edit();

-- Existing permissive policies must be replaced, not merely supplemented by
-- another permissive policy. The legacy UI reserves club/business edits for admin.
drop policy "Permitir inserción a todos los usuarios autenticados" on public.clubes;
drop policy "Permitir lectura a todos los usuarios autenticados" on public.clubes;
drop policy "Permitir todo a usuarios autenticados en clientes" on public.clientes;
drop policy "Permitir todo a usuarios autenticados en cotizaciones" on public.cotizaciones;
drop policy "Permitir todo a usuarios autenticados en servicios" on public.servicios;
create policy legacy_guard_clubs_read on public.clubes for select to authenticated
  using (actv_legacy_guard.staff_role() is not null);
create policy legacy_guard_clubs_admin on public.clubes for all to authenticated
  using (actv_legacy_guard.staff_role()='Administrador') with check (actv_legacy_guard.staff_role()='Administrador');
create policy legacy_guard_client_admin on public.clientes for all to authenticated
  using (actv_legacy_guard.staff_role()='Administrador') with check (actv_legacy_guard.staff_role()='Administrador');
create policy legacy_guard_quote_admin on public.cotizaciones for all to authenticated
  using (actv_legacy_guard.staff_role()='Administrador') with check (actv_legacy_guard.staff_role()='Administrador');
create policy legacy_guard_service_admin on public.servicios for all to authenticated
  using (actv_legacy_guard.staff_role()='Administrador') with check (actv_legacy_guard.staff_role()='Administrador');

-- Preserve the old public JPEG URL rendering contract (bucket stays public).
-- SQL metadata/listing and writes are separately restricted; the HTTP public
-- object endpoint is explicitly outside the protection of these policies.
drop policy "Permitir lectura de evidencias" on storage.objects;
drop policy "Permitir subir evidencias" on storage.objects;
create policy legacy_evidence_read on storage.objects for select to authenticated
  using (bucket_id='evidencias_kits' and actv_legacy_guard.staff_role() in ('Administrador','Moderador'));
create policy legacy_evidence_upload on storage.objects for insert to authenticated
  with check (bucket_id='evidencias_kits' and actv_legacy_guard.staff_role() in ('Administrador','Moderador'));
create policy legacy_evidence_anon_guard on storage.objects as restrictive for all to anon
  using (bucket_id<>'evidencias_kits') with check (bucket_id<>'evidencias_kits');
create policy legacy_evidence_auth_read_guard on storage.objects as restrictive for select to authenticated
  using (bucket_id<>'evidencias_kits' or actv_legacy_guard.staff_role() in ('Administrador','Moderador'));
create policy legacy_evidence_auth_insert_guard on storage.objects as restrictive for insert to authenticated
  with check (bucket_id<>'evidencias_kits' or actv_legacy_guard.staff_role() in ('Administrador','Moderador'));
create policy legacy_evidence_auth_update_guard on storage.objects as restrictive for update to authenticated
  using (bucket_id<>'evidencias_kits') with check (bucket_id<>'evidencias_kits');
create policy legacy_evidence_auth_delete_guard on storage.objects as restrictive for delete to authenticated
  using (bucket_id<>'evidencias_kits');
