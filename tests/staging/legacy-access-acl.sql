-- Legacy-shaped, isolated SQL regression. No business data is copied.
begin;

insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data) values
 ('a7000000-0000-4000-8000-000000000001','acl-manager@example.invalid',now(),'{}','{}'),
 ('a7000000-0000-4000-8000-000000000002','acl-runner@example.invalid',now(),'{"rol":"Administrador"}','{}');
insert into actv_payments.staff(user_id,role) values ('a7000000-0000-4000-8000-000000000001','manager');

-- Assert browser grants across the whole application catalogue. The list of
-- intentionally anonymous RPCs is small and must be reviewed when it changes.
do $$
declare sequence_name text;
begin
  assert (select array_agg(proname::text order by proname) from pg_proc where pronamespace='public'::regnamespace
    and proname like 'actv_%' and has_function_privilege('anon',oid,'EXECUTE')) = array[
      'actv_calendar_flyer_access','actv_public_achievement','actv_public_capture_status','actv_public_community_calendar','actv_public_community_edition','actv_public_community_edition_exists','actv_public_event_edition','actv_public_privacy_policy',
      'actv_public_race_info','actv_public_race_schedule','actv_public_races','actv_public_runner_profile','actv_registration_policy'];
  assert not exists(select from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r'
    and (not c.relrowsecurity and (has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE')
      or has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE'))
      or has_table_privilege('anon',c.oid,'TRUNCATE,REFERENCES,TRIGGER')
      or has_table_privilege('authenticated',c.oid,'TRUNCATE,REFERENCES,TRIGGER')));
  foreach sequence_name in array array['Tabla de Atletas_id_seq','clubes_id_seq','cotizaciones_folio_seq'] loop
    assert not has_sequence_privilege('anon',format('public.%I',sequence_name),'SELECT,UPDATE,USAGE');
    assert not has_sequence_privilege('authenticated',format('public.%I',sequence_name),'SELECT,UPDATE,USAGE');
  end loop;
end $$;

-- Owner defaults must not silently reintroduce broad browser permissions.
create table public.actv_acl_fixture_probe(id integer);
create sequence public.actv_acl_fixture_probe_sequence;
create function public.actv_acl_fixture_probe_function() returns boolean language sql as $$ select true $$;
do $$ begin
  assert not has_table_privilege('anon','public.actv_acl_fixture_probe','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
  assert not has_table_privilege('authenticated','public.actv_acl_fixture_probe','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
  assert not has_sequence_privilege('anon','public.actv_acl_fixture_probe_sequence','SELECT,UPDATE,USAGE');
  assert not has_sequence_privilege('authenticated','public.actv_acl_fixture_probe_sequence','SELECT,UPDATE,USAGE');
  assert not has_function_privilege('anon','public.actv_acl_fixture_probe_function()','EXECUTE');
  assert not has_function_privilege('authenticated','public.actv_acl_fixture_probe_function()','EXECUTE');
end $$;

-- Model the historic broad Storage ACL and a permissive policy. Restrictive
-- bucket configuration guards apply even with that policy in place, while
-- leaving unrelated bucket operations and role-scoped object reads intact.
grant select,insert,update,delete on storage.buckets to anon,authenticated;
create policy acl_fixture_permissive_bucket on storage.buckets for all to anon,authenticated using(true) with check(true);
insert into storage.buckets(id,name,public) values ('acl-fixture-ordinary','acl-fixture-ordinary',false);

-- Supabase Storage protects direct DELETE at statement level, before RLS can
-- return zero rows. Independently assert the installed candidate policy for
-- both browser roles, including when the underlying service uses its API.
do $$ begin
  assert exists(select from pg_policy p where p.polrelid='storage.buckets'::regclass
    and p.polname='actv_private_bucket_delete_guard' and not p.polpermissive and p.polcmd='d'
    and p.polroles @> array['anon'::regrole::oid,'authenticated'::regrole::oid]
    and pg_get_expr(p.polqual,p.polrelid) = '(id <> ALL (ARRAY[''evidencias_kits''::text, ''calendar-flyers''::text]))');
end $$;

set local role anon;
select set_config('request.jwt.claim.role','anon',true);
select set_config('request.jwt.claim.sub','',true);
do $$
declare managed_delete_guard boolean := exists(select from pg_trigger t join pg_proc p on p.oid=t.tgfoid
  where t.tgrelid='storage.buckets'::regclass and p.pronamespace='storage'::regnamespace
    and p.proname='protect_delete' and t.tgenabled in ('O','A') and t.tgtype=10);
begin
  begin
    perform nextval('public.cotizaciones_folio_seq');
    raise exception 'Anonymous could consume a private folio';
  exception when insufficient_privilege then null; end;
  update storage.buckets set public=true where id in ('evidencias_kits','calendar-flyers','actv-runner-photos');
  assert not found;
  begin
    delete from storage.buckets where id in ('evidencias_kits','calendar-flyers','actv-runner-photos');
    assert not found, 'Anonymous deleted a protected bucket';
    assert not managed_delete_guard, 'Managed Storage should reject direct deletion';
  exception when insufficient_privilege then
    assert managed_delete_guard and sqlerrm='Direct deletion from storage tables is not allowed. Use the Storage API instead.',
      'Unexpected error rejecting direct bucket deletion';
  end;
  update storage.buckets set public=true where id='acl-fixture-ordinary';
  assert found;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000002',true);
do $$ begin
  assert not public.actv_is_payment_staff();
  begin
    perform setval('public.cotizaciones_folio_seq',1000000);
    raise exception 'Runner could alter quote sequence';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.cotizaciones(nombre_evento) values ('Denied runner insert');
    raise exception 'Runner could create quote';
  exception when insufficient_privilege then null; end;
  update storage.buckets set public=true where id in ('evidencias_kits','calendar-flyers','actv-runner-photos');
  assert not found;
  begin
    update storage.buckets set id='evidencias_kits' where id='acl-fixture-ordinary';
    raise exception 'Runner could replace protected bucket';
  exception when insufficient_privilege or unique_violation then null; end;
end $$;

select set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000001',true);
do $$
declare first_folio integer; second_folio integer; saved jsonb;
  managed_delete_guard boolean := exists(select from pg_trigger t join pg_proc p on p.oid=t.tgfoid
    where t.tgrelid='storage.buckets'::regclass and p.pronamespace='storage'::regnamespace
      and p.proname='protect_delete' and t.tgenabled in ('O','A') and t.tgtype=10);
begin
  assert public.actv_is_payment_manager();
  insert into public.servicios(id,nombre,precio_unitario,tipo_cobro) values ('a7000000-0000-4000-8000-000000000011','Fixture service',0,'Fijo');
  insert into public.cotizaciones(nombre_evento,asistentes_esperados,desglose_servicios) values ('Fixture quote 1',1,'[{"id":"a7000000-0000-4000-8000-000000000011","nombre":"Fixture service","tipo":"Fijo","precio_unitario":0,"total_linea":0}]') returning folio into first_folio;
  insert into public.cotizaciones(nombre_evento,asistentes_esperados,desglose_servicios) values ('Fixture quote 2',1,'[{"id":"a7000000-0000-4000-8000-000000000011","nombre":"Fixture service","tipo":"Fijo","precio_unitario":0,"total_linea":0}]') returning folio into second_folio;
  assert first_folio is not null and second_folio=first_folio+1;
  saved := public.actv_save_club(null,jsonb_build_object('nombre','Fixture ACL club','responsable1','Fixture','telefono1','5551234567'));
  assert (saved->>'id')::bigint is not null;
  update storage.buckets set public=true where id in ('evidencias_kits','calendar-flyers','actv-runner-photos');
  assert not found;
  begin
    delete from storage.buckets where id in ('evidencias_kits','calendar-flyers','actv-runner-photos');
    assert not found, 'Manager deleted a protected bucket';
    assert not managed_delete_guard, 'Managed Storage should reject direct deletion';
  exception when insufficient_privilege then
    assert managed_delete_guard and sqlerrm='Direct deletion from storage tables is not allowed. Use the Storage API instead.',
      'Unexpected error rejecting direct bucket deletion';
  end;
end $$;
reset role;
do $$ begin
  assert (select count(*)=3 and bool_and(not public) from storage.buckets where id in ('evidencias_kits','calendar-flyers','actv-runner-photos'));
end $$;
rollback;
