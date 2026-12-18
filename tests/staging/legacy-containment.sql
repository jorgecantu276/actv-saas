\set ON_ERROR_STOP on
begin;
do $$ begin
  assert current_database()='actv_legacy_containment';
  assert to_regnamespace('actv_payments') is null;
  assert not exists(select 1 from public.eventos) and not exists(select 1 from public.perfiles), 'Fixture must start empty';
end $$;

-- The old trigger creates valid-looking staff profiles from untrusted data.
insert into auth.users(id,email,raw_user_meta_data) values
 ('11111111-1111-4111-8111-111111111111','admin@synthetic.invalid','{"rol":"Administrador"}'),
 ('22222222-2222-4222-8222-222222222222','moderator@synthetic.invalid','{"rol":"Moderador"}'),
 ('33333333-3333-4333-8333-333333333333','cashier@synthetic.invalid','{"rol":"Cajero"}'),
 ('44444444-4444-4444-8444-444444444444','pdv@synthetic.invalid','{"rol":"PDV ACTV"}'),
 ('55555555-5555-4555-8555-555555555555','unverified@synthetic.invalid','{"rol":"Administrador"}'),
 ('66666666-6666-4666-8666-666666666666','revoked@synthetic.invalid','{"rol":"PDV ACTV"}');
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','Fixture A',current_date,'Fixture','5k',100),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2','Fixture B',current_date,'Fixture','10k',200);
update public.perfiles set eventos_asignados=array['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'::uuid]
 where id in ('22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333');
insert into public.atletas(id,nombre,apellido,telefono,telefono_emergencia,talla_playera,usuario_id) values
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1','Synthetic','A','000','000','M','11111111-1111-4111-8111-111111111111'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2','Synthetic','B','000','000','S','11111111-1111-4111-8111-111111111111');
insert into public.inscripciones(id,atleta_id,evento_id,folio_asignado,monto_pagado,metodo_pago,paquete_comprado,usuario_id) values
 ('cccccccc-cccc-4ccc-8ccc-ccccccccccc1','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','001',100,'efectivo','General','11111111-1111-4111-8111-111111111111'),
 ('cccccccc-cccc-4ccc-8ccc-ccccccccccc2','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2','001',200,'efectivo','General',null);
insert into public.clubes(nombre) values('Synthetic Club');
insert into public.clientes(nombre_completo) values ('Synthetic client');
insert into public.servicios(nombre,precio_unitario,tipo_cobro) values ('Synthetic service',100,'Fijo');
insert into storage.objects(bucket_id,name) values('evidencias_kits','existing-fixture.jpg');

-- Baseline evidence: role and grants in this clone are those of the legacy
-- schema; use catalog checks, then restrict. No access against the live app.
do $$ begin
  assert (select rol='Administrador' from public.perfiles where id='55555555-5555-4555-8555-555555555555');
  assert has_table_privilege('anon','public.inscripciones','SELECT');
  assert has_table_privilege('authenticated','public.perfiles','UPDATE');
end $$;
\ir ../../ops/legacy-containment/rehearsal-policies.sql

-- An independent reviewed cohort, explicitly chosen in this test. It is not
-- generated from perfiles or the Auth metadata.
insert into actv_legacy_guard.approved_staff(user_id,role,assigned_events,active) values
 ('11111111-1111-4111-8111-111111111111','Administrador','{}',true),
 ('22222222-2222-4222-8222-222222222222','Moderador',array['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'::uuid],true),
 ('33333333-3333-4333-8333-333333333333','Cajero',array['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'::uuid],true),
 ('44444444-4444-4444-8444-444444444444','PDV ACTV','{}',true),
 ('66666666-6666-4666-8666-666666666666','PDV ACTV','{}',false);
insert into auth.users(id,email,raw_user_meta_data) values
 ('77777777-7777-4777-8777-777777777777','new@synthetic.invalid','{"rol":"Administrador"}');
do $$ begin
  assert not exists(select 1 from public.perfiles where id='77777777-7777-4777-8777-777777777777'), 'Public signup must not create a privileged profile';
  assert not has_table_privilege('anon','public.inscripciones','SELECT');
  assert not has_table_privilege('authenticated','public.perfiles','UPDATE');
  assert not has_table_privilege('authenticated','public.inscripciones','TRUNCATE');
  assert not has_table_privilege('authenticated','actv_legacy_guard.approved_staff','SELECT');
  assert not has_sequence_privilege('authenticated','public.clubes_id_seq','USAGE');
  assert not has_sequence_privilege('authenticated','public.cotizaciones_folio_seq','USAGE');
  assert not has_sequence_privilege('authenticated','public.cotizaciones_folio_seq','UPDATE');
  assert not has_function_privilege('anon','public.limpiar_evidencias_antiguas()','EXECUTE');
  assert not has_function_privilege('authenticated','public.limpiar_evidencias_antiguas()','EXECUTE');
  assert (select public from storage.buckets where id='evidencias_kits'), 'Legacy public object URLs deliberately remain a residual risk';
end $$;

set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $$ begin
  begin perform 1 from public.atletas; raise exception 'anon read unexpectedly succeeded'; exception when insufficient_privilege then null; end;
  assert not exists(select from storage.objects where bucket_id='evidencias_kits');
  begin insert into storage.objects(bucket_id,name) values('evidencias_kits','anon.jpg'); raise exception 'anon uploaded evidence'; exception when insufficient_privilege then null; end;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','55555555-5555-4555-8555-555555555555',true);
select set_config('request.jwt.claim.role','service_role',true);
do $$ begin
  assert actv_legacy_guard.staff_role() is null, 'Forged old admin role cannot confer permission';
  assert not exists(select from public.perfiles);
  assert not exists(select from public.eventos);
  assert not exists(select from public.inscripciones);
  assert not exists(select from public.atletas);
  assert not exists(select from public.clientes);
  assert not exists(select from storage.objects where bucket_id='evidencias_kits');
  begin insert into public.atletas(nombre,apellido,telefono,telefono_emergencia,talla_playera) values('No','Access','000','000','M'); raise exception 'Forged admin wrote athlete'; exception when insufficient_privilege then null; end;
  begin update public.perfiles set rol='Administrador' where id=auth.uid(); raise exception 'profile role writer unexpectedly allowed'; exception when insufficient_privilege then null; end;
  begin perform nextval('public.clubes_id_seq'); raise exception 'unauthorized club sequence allocation'; exception when insufficient_privilege then null; end;
  begin perform nextval('public.cotizaciones_folio_seq'); raise exception 'unauthorized quote sequence allocation'; exception when insufficient_privilege then null; end;
  begin perform setval('public.cotizaciones_folio_seq',1000); raise exception 'unauthorized quote sequence mutation'; exception when insufficient_privilege then null; end;
  begin perform actv_legacy_guard.allocate_quote_folio(); raise exception 'unauthorized default allocator'; exception when insufficient_privilege then null; end;
  begin insert into public.cotizaciones(nombre_evento) values('Unauthorized quote'); raise exception 'unauthorized quote insert'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','66666666-6666-4666-8666-666666666666',true);
do $$ begin
  assert actv_legacy_guard.staff_role() is null and not exists(select from public.eventos), 'Revoked staff retains no business access';
end $$;
select set_config('request.jwt.claim.sub','77777777-7777-4777-8777-777777777777',true);
do $$ begin
  assert actv_legacy_guard.staff_role() is null and not exists(select from public.atletas), 'Public signup has no staff access';
end $$;

select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
do $$ declare inserted uuid; n bigint; begin
  assert (select count(*) from public.eventos)=1;
  assert (select count(*) from public.atletas)=2, 'Shared directory needed for legacy quick lookup';
  assert (select count(*) from public.inscripciones)=1, 'Cashier sees own assigned event only';
  assert (select count(*) from public.perfiles where id='11111111-1111-4111-8111-111111111111')=1, 'Receipt issuer label must resolve';
  insert into public.atletas(nombre,apellido,telefono,telefono_emergencia,talla_playera,usuario_id)
    values('Synthetic','New','000','000','M',auth.uid()) returning id into inserted;
  insert into public.inscripciones(atleta_id,evento_id,folio_asignado,monto_pagado,metodo_pago,paquete_comprado,usuario_id)
    values(inserted,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','002',100,'efectivo','General',auth.uid());
  assert exists (select 1 from public.inscripciones i join public.atletas a on a.id=i.atleta_id join public.eventos e on e.id=i.evento_id where i.folio_asignado='002');
  begin insert into public.inscripciones(atleta_id,evento_id,folio_asignado,monto_pagado,metodo_pago,usuario_id)
    values(inserted,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2','002',200,'efectivo',auth.uid()); raise exception 'cross-event sale permitted'; exception when insufficient_privilege then null; end;
  begin insert into public.inscripciones(atleta_id,evento_id,folio_asignado,monto_pagado,metodo_pago,usuario_id)
    values(inserted,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','003',100,'efectivo','11111111-1111-4111-8111-111111111111'); raise exception 'actor spoof permitted'; exception when insufficient_privilege then null; end;
  update public.inscripciones set monto_pagado=1 where folio_asignado='002'; get diagnostics n=row_count; assert n=0;
  assert not exists(select from public.clientes);
  begin perform actv_legacy_guard.allocate_quote_folio(); raise exception 'cashier allocated quote folio'; exception when insufficient_privilege then null; end;
  begin insert into storage.objects(bucket_id,name) values('evidencias_kits','cashier.jpg'); raise exception 'cashier uploaded kit'; exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
do $$ declare n bigint; begin
  assert (select count(*) from public.eventos)=1;
  assert (select count(*) from public.inscripciones)=2;
  update public.eventos set descripcion='Reviewed fixture change' where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'; get diagnostics n=row_count; assert n=1;
  update public.eventos set descripcion='Out of scope' where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'; get diagnostics n=row_count; assert n=0;
  insert into storage.objects(bucket_id,name) values('evidencias_kits','kit_001_fixture.jpg');
  update public.inscripciones set kit_entregado=true,foto_evidencia='https://fixture.invalid/storage/v1/object/public/evidencias_kits/kit_001_fixture.jpg' where id='cccccccc-cccc-4ccc-8ccc-ccccccccccc1'; get diagnostics n=row_count; assert n=1;
  begin update public.inscripciones set monto_pagado=1 where id='cccccccc-cccc-4ccc-8ccc-ccccccccccc1'; raise exception 'moderator altered the cash record'; exception when insufficient_privilege then null; end;
  begin update public.inscripciones set kit_entregado=true,foto_evidencia='https://fixture.invalid/repeated.jpg' where id='cccccccc-cccc-4ccc-8ccc-ccccccccccc1'; raise exception 'repeated handover allowed'; exception when insufficient_privilege then null; end;
  update public.inscripciones set kit_entregado=true,foto_evidencia='https://fixture.invalid/outside.jpg' where id='cccccccc-cccc-4ccc-8ccc-ccccccccccc2'; get diagnostics n=row_count; assert n=0;
  delete from public.inscripciones where id='cccccccc-cccc-4ccc-8ccc-ccccccccccc1'; get diagnostics n=row_count; assert n=0;
end $$;

select set_config('request.jwt.claim.sub','44444444-4444-4444-8444-444444444444',true);
do $$ declare n bigint; begin
  assert (select count(*) from public.eventos)=2;
  assert (select count(*) from public.inscripciones)=3;
  insert into public.inscripciones(atleta_id,evento_id,folio_asignado,monto_pagado,metodo_pago,usuario_id) values
    ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2','002',200,'efectivo',auth.uid());
  update public.eventos set descripcion='PDV edit' where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'; get diagnostics n=row_count; assert n=0;
  assert not exists(select from public.cotizaciones);
end $$;

select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
do $$ declare c uuid; t bigint; n bigint; begin
  assert (select count(*) from public.eventos)=2 and (select count(*) from public.inscripciones)=4;
  insert into public.clubes(nombre) values('Fixture add') returning id into t;
  update public.clubes set nombre='Fixture edited' where id=t; get diagnostics n=row_count; assert n=1;
  delete from public.clubes where id=t; get diagnostics n=row_count; assert n=1;
  select id into c from public.clientes limit 1;
  insert into public.cotizaciones(cliente_id,nombre_evento,asistentes_esperados) values(c,'Fixture quote',20);
  assert exists(select from public.cotizaciones join public.clientes on cliente_id=public.clientes.id);
  update public.inscripciones set monto_pagado=200 where id='cccccccc-cccc-4ccc-8ccc-ccccccccccc2'; get diagnostics n=row_count; assert n=1;
  begin update public.perfiles set rol='Administrador' where id='33333333-3333-4333-8333-333333333333'; raise exception 'emergency staff administration freeze bypassed'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role service_role;
select set_config('request.jwt.claim.sub','',true);
insert into public.cotizaciones(nombre_evento) values('Synthetic service quote');
reset role;
insert into public.cotizaciones(nombre_evento) values('Synthetic owner quote');
do $$ begin
  assert (select monto_pagado=100 and kit_entregado and foto_evidencia like '%kit_001_fixture.jpg' from public.inscripciones where id='cccccccc-cccc-4ccc-8ccc-ccccccccccc1');
  assert (select monto_pagado=200 and not kit_entregado from public.inscripciones where id='cccccccc-cccc-4ccc-8ccc-ccccccccccc2');
  assert (select rol='Cajero' from public.perfiles where id='33333333-3333-4333-8333-333333333333');
  assert (select count(*) from public.cotizaciones)=3, 'Manager, trusted service and local owner quote defaults persist correctly';
end $$;
rollback;
\echo PASS legacy-containment: synthetic direct SQL roles, sale, kit, admin quote, frozen staff authority, public evidence residual
