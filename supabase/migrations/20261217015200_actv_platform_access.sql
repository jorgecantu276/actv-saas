begin;

-- Browser permissions are explicit. Legacy GRANT ALL also included TRUNCATE,
-- which bypasses row policies.
revoke all on public.perfiles, public.atletas, public.eventos, public.inscripciones
  from public, anon, authenticated;
grant select on public.perfiles, public.inscripciones to authenticated;
grant select, insert, update, delete on public.atletas, public.eventos to authenticated;

alter policy actv_profile_read on public.perfiles using (id=(select auth.uid()));
drop policy actv_profile_admin on public.perfiles;
drop policy actv_registrations_kit on public.inscripciones;

do $$
declare relation text;
begin
  foreach relation in array array['Tabla de Atletas','clientes','cotizaciones','servicios','clubes'] loop
    if to_regclass(format('public.%I',relation)) is null then continue; end if;
    execute format('alter table public.%I enable row level security',relation);
    execute format('revoke all on public.%I from public, anon, authenticated',relation);
    if relation = 'clubes' then
      -- Writes use the directory RPCs, whose validation and audit apply to staff.
      execute 'grant select on public.clubes to authenticated';
    elsif relation <> 'Tabla de Atletas' then
      execute format('drop policy if exists actv_legacy_staff_only on public.%I',relation);
      execute format('create policy actv_quotes_manager on public.%I as restrictive for all to public
        using ((select public.actv_is_payment_manager()))
        with check ((select public.actv_is_payment_manager()))',relation);
      execute format('grant select, insert, update, delete on public.%I to authenticated',relation);
    end if;
  end loop;
end
$$;

-- Signup creates an account without staff access. The Auth metadata only
-- contributes the display name; trusted staff provisioning sets role mirrors.
do $ddl$
begin
  if to_regprocedure('public.handle_new_user()') is not null then
    execute $definition$
      create or replace function public.handle_new_user() returns trigger
      language plpgsql security definer set search_path='' as $body$
      begin
        insert into public.perfiles (id,email,nombre_completo,rol)
        values (new.id,new.email,new.raw_user_meta_data->>'nombre_completo','Sin acceso')
        on conflict (id) do nothing;
        return new;
      end
      $body$
    $definition$;
  end if;
end
$ddl$;
-- Retain the legacy functions for database-owned dependencies, if present.
do $$
declare signature text;
begin
  foreach signature in array array['handle_new_user()', 'borrar_archivo_storage_al_limpiar()', 'limpiar_evidencias_antiguas()'] loop
    if to_regprocedure('public.' || signature) is not null then
      execute 'revoke execute on function public.' || signature || ' from public, anon, authenticated';
    end if;
  end loop;
end
$$;

-- Service and database-owner workflows retain their privileges. Browser access
-- stays on the existing scoped RPCs even if schema exposure changes.
revoke all on schema actv_payments from public, anon, authenticated;
revoke all on all tables in schema actv_payments from public, anon, authenticated;
revoke execute on all functions in schema actv_payments from public, anon, authenticated;
alter default privileges in schema actv_payments revoke all on tables from public, anon, authenticated;
alter default privileges in schema actv_payments revoke execute on functions from anon, authenticated;
do $$
declare relation record;
begin
  for relation in select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='actv_payments' and c.relkind in ('r','p') and not c.relrowsecurity
  loop
    execute format('alter table actv_payments.%I enable row level security',relation.relname);
  end loop;
end
$$;

-- A restrictive policy is checked for function privileges even on other
-- buckets. Give anon a separate kit denial so public flyer reads still work.
alter policy actv_evidence_guard on storage.objects to authenticated;
create policy actv_evidence_anon_guard on storage.objects as restrictive for all to anon
  using (bucket_id<>'evidencias_kits') with check (bucket_id<>'evidencias_kits');
notify pgrst,'reload schema';
commit;
