-- Synthetic retained state. Apply to the legacy schema before candidate migrations.
-- This fixture must never be executed in any shared or production database.
begin;
do $$ begin
  assert current_database() in ('actv_legacy_adoption','actv_native_retained'), 'Unexpected rehearsal database';
  assert not exists(select from pg_namespace where nspname='actv_payments'), 'Seed must precede candidate migrations';
end $$;

insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
values ('ad160000-0000-4000-8000-000000000001','retained-manager@example.invalid',now(),'{"rol":"Administrador","nombre_completo":"Synthetic manager"}'),
       ('ad160000-0000-4000-8000-000000000002','retained-cashier@example.invalid',now(),'{"rol":"Cajero","nombre_completo":"Synthetic cashier"}');

insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1,cupo_maximo,folio_inicial)
values ('ad160001-0000-4000-8000-000000000001','Synthetic retained 5K',current_date-7,'ACTV','5K',150,20,1),
       ('ad160001-0000-4000-8000-000000000002','Synthetic retained 10K',current_date-7,'ACTV','10K',200,null,1);
update public.perfiles set eventos_asignados=array['ad160001-0000-4000-8000-000000000001']::uuid[] where id='ad160000-0000-4000-8000-000000000002';

insert into public.clubes(id,nombre,responsable1,telefono1)
  values (161001,'Synthetic retained club','Synthetic representative','8685550100');
insert into public.atletas(id,nombre,apellido,telefono,telefono_emergencia,talla_playera,email,club,usuario_id)
values ('ad160002-0000-4000-8000-000000000001','Synthetic','First','8685550100','8685550101','M',null,'Synthetic retained club','ad160000-0000-4000-8000-000000000002'),
       ('ad160002-0000-4000-8000-000000000002','Synthetic','Second','8685550100','8685550101','L',null,'Synthetic retained club',null);

insert into public.inscripciones(id,atleta_id,evento_id,folio_asignado,monto_pagado,metodo_pago,paquete_comprado,usuario_id,kit_entregado,foto_evidencia)
values
 ('ad160003-0000-4000-8000-000000000001','ad160002-0000-4000-8000-000000000001','ad160001-0000-4000-8000-000000000001','001',150,'efectivo','General','ad160000-0000-4000-8000-000000000002',true,'https://synthetic.supabase.co/storage/v1/object/public/evidencias_kits/unique.jpg'),
 ('ad160003-0000-4000-8000-000000000002','ad160002-0000-4000-8000-000000000001','ad160001-0000-4000-8000-000000000002','001',200,'efectivo','General',null,false,'https://synthetic.supabase.co/storage/v1/object/public/evidencias_kits/ambiguous.jpg'),
 ('ad160003-0000-4000-8000-000000000003','ad160002-0000-4000-8000-000000000002','ad160001-0000-4000-8000-000000000001','002',150,'efectivo','General',null,true,'https://synthetic.supabase.co/storage/v1/object/public/evidencias_kits/ambiguous.jpg'),
 ('ad160003-0000-4000-8000-000000000004','ad160002-0000-4000-8000-000000000002','ad160001-0000-4000-8000-000000000002','002',200,'efectivo','General',null,true,'https://synthetic.supabase.co/storage/v1/object/public/evidencias_kits/missing.jpg'),
 ('ad160003-0000-4000-8000-000000000005',null,'ad160001-0000-4000-8000-000000000001','003',150,'efectivo',null,null,false,null),
 ('ad160003-0000-4000-8000-000000000006',null,null,'003',150,'efectivo',null,null,true,'https://synthetic.supabase.co/storage/v1/object/public/evidencias_kits/no-event.jpg'),
 ('ad160003-0000-4000-8000-000000000007','ad160002-0000-4000-8000-000000000002','ad160001-0000-4000-8000-000000000001','004',150,'efectivo','General',null,true,'https://foreign.supabase.co/storage/v1/object/public/evidencias_kits/wrong-origin.jpg'),
 ('ad160003-0000-4000-8000-000000000008','ad160002-0000-4000-8000-000000000001','ad160001-0000-4000-8000-000000000001',null,150,'efectivo','General',null,false,null),
 ('ad160003-0000-4000-8000-000000000009','ad160002-0000-4000-8000-000000000002','ad160001-0000-4000-8000-000000000002','  ',200,'efectivo','General',null,false,null);

insert into storage.objects(bucket_id,name,metadata) values
 ('evidencias_kits','unique.jpg','{"mimetype":"image/jpeg"}'),
 ('evidencias_kits','ambiguous.jpg','{"mimetype":"image/jpeg"}'),
 ('evidencias_kits','no-event.jpg','{"mimetype":"image/jpeg"}'),
 ('evidencias_kits','wrong-origin.jpg','{"mimetype":"image/jpeg"}'),
 ('evidencias_kits','orphan.jpg','{"mimetype":"image/jpeg"}');

insert into public.clientes(id,nombre_completo,telefono) values ('ad160004-0000-4000-8000-000000000001','Synthetic client','8685550100');
insert into public.servicios(id,nombre,precio_unitario,tipo_cobro) values ('ad160004-0000-4000-8000-000000000002','Synthetic quote service',100,'Fijo');
insert into public.cotizaciones(id,folio,cliente_id,nombre_evento,desglose_servicios,subtotal,total,iva,descuento,estado)
values ('ad160004-0000-4000-8000-000000000003',161001,'ad160004-0000-4000-8000-000000000001','Synthetic quote','[{"concepto":"Synthetic quote service","cantidad":1,"subtotal":100}]',100,100,0,0,'Borrador');

-- Snapshot legacy business rows before the migration. Store only synthetic fixture data.
create schema actv_legacy_fixture;
create table actv_legacy_fixture.retained(source text primary key, rows jsonb not null);
insert into actv_legacy_fixture.retained values
 ('auth.users',(select jsonb_agg(to_jsonb(t) order by id) from auth.users t)),
 ('public.perfiles',(select jsonb_agg(to_jsonb(t) order by id) from public.perfiles t)),
 ('public.atletas',(select jsonb_agg(to_jsonb(t) order by id) from public.atletas t)),
 ('public.eventos',(select jsonb_agg(to_jsonb(t) order by id) from public.eventos t)),
 ('public.inscripciones',(select jsonb_agg(to_jsonb(t) order by id) from public.inscripciones t)),
 ('public.clubes',(select jsonb_agg(to_jsonb(t) order by id) from public.clubes t)),
 ('public.clientes',(select jsonb_agg(to_jsonb(t) order by id) from public.clientes t)),
 ('public.servicios',(select jsonb_agg(to_jsonb(t) order by id) from public.servicios t)),
 ('public.cotizaciones',(select jsonb_agg(to_jsonb(t) order by id) from public.cotizaciones t)),
 ('storage.objects',(select jsonb_agg(to_jsonb(t) order by id) from storage.objects t));
commit;
