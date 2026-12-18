begin;

-- The historical table grants also granted SELECT, UPDATE and USAGE on the
-- independently protected sequences. Row policies on cotizaciones, clubes and
-- the retired athlete table cannot prevent a caller from invoking setval.
do $$
declare sequence_name text;
begin
  foreach sequence_name in array array['Tabla de Atletas_id_seq','clubes_id_seq','cotizaciones_folio_seq'] loop
    if to_regclass(format('public.%I',sequence_name)) is not null then
      execute format('revoke all on sequence public.%I from public,anon,authenticated',sequence_name);
    end if;
  end loop;
end $$;

-- Quote creation continues to use the original sequence and default expression.
-- The caller can only allocate through this internal, role-checked default;
-- it has no browser schema USAGE and does not grant setval access.
create function actv_payments.next_quote_folio() returns integer
language plpgsql security definer set search_path='' as $$
begin
  if not actv_payments.is_manager(auth.uid())
    and current_setting('role') <> 'service_role'
    and not (current_setting('role')='none' and session_user in ('postgres','supabase_admin','service_role')) then
    raise insufficient_privilege;
  end if;
  return nextval('public.cotizaciones_folio_seq'::regclass)::integer;
end $$;
revoke all on function actv_payments.next_quote_folio() from public,anon,authenticated;
grant execute on function actv_payments.next_quote_folio() to authenticated,service_role;
do $$ begin
  if to_regclass('public.cotizaciones') is not null and to_regclass('public.cotizaciones_folio_seq') is not null then
    alter table public.cotizaciones alter column folio set default actv_payments.next_quote_folio();
  end if;
end $$;

-- Restrict future application objects created by this migration role without
-- changing privileges on existing objects or roles managed by Supabase.
-- PostgreSQL's implicit PUBLIC EXECUTE is a global default and cannot be
-- canceled with a schema-local REVOKE. New RPCs continue to grant explicitly.
alter default privileges in schema public revoke all on tables from anon,authenticated;
alter default privileges in schema public revoke all on sequences from anon,authenticated;
alter default privileges in schema public revoke execute on functions from anon,authenticated;
alter default privileges revoke execute on functions from public;

-- Protected bucket configuration is part of the data boundary. A legacy
-- permissive storage.buckets policy must not let an anonymous/authenticated
-- request switch a private bucket to public, delete it or replace its ID.
-- Keep the Storage API's service-role and existing row-scoped object policies.
do $$ begin
  if exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='storage' and c.relname='buckets' and not c.relrowsecurity) then
    alter table storage.buckets enable row level security;
  end if;
end $$;
create policy actv_private_bucket_insert_guard on storage.buckets as restrictive for insert to anon,authenticated
  with check (id not in ('evidencias_kits','calendar-flyers'));
create policy actv_private_bucket_update_guard on storage.buckets as restrictive for update to anon,authenticated
  using (id not in ('evidencias_kits','calendar-flyers'))
  with check (id not in ('evidencias_kits','calendar-flyers'));
create policy actv_private_bucket_delete_guard on storage.buckets as restrictive for delete to anon,authenticated
  using (id not in ('evidencias_kits','calendar-flyers'));

notify pgrst,'reload schema';
commit;
