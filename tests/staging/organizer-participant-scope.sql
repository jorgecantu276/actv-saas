begin;

-- Synthetic legacy-shaped registrations. The transaction never leaves data.
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data) values
 ('a9000000-0000-4000-8000-000000000001','organizer-scope-manager@example.invalid',now(),'{}','{}'),
 ('a9000000-0000-4000-8000-000000000002','organizer-scope-staff@example.invalid',now(),'{}','{"actv_staff_identity":true}'),
 ('a9000000-0000-4000-8000-000000000003','organizer-scope-owner@example.invalid',now(),'{}','{}'),
 ('a9000000-0000-4000-8000-000000000004','organizer-scope-other@example.invalid',now(),'{}','{}');
insert into actv_payments.staff(user_id,role) values
 ('a9000000-0000-4000-8000-000000000001','manager'),('a9000000-0000-4000-8000-000000000002','cashier');
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1) values
 ('b9000000-0000-4000-8000-000000000001','Organizer scope race',current_date-1,'Synthetic organizer','5K',180),
 ('b9000000-0000-4000-8000-000000000002','Unrelated race',current_date-1,'Otro organizador','5K',180);
insert into actv_payments.staff_events(user_id,event_id) values
 ('a9000000-0000-4000-8000-000000000002','b9000000-0000-4000-8000-000000000001');
insert into actv_payments.organizers(id,name) values
 ('c9000000-0000-4000-8000-000000000001','Organizador permitido'),('c9000000-0000-4000-8000-000000000002','Otro organizador');
insert into actv_payments.members(organizer_id,user_id) values
 ('c9000000-0000-4000-8000-000000000001','a9000000-0000-4000-8000-000000000003'),
 ('c9000000-0000-4000-8000-000000000002','a9000000-0000-4000-8000-000000000004');
insert into actv_payments.events(event_id,organizer_id) values
 ('b9000000-0000-4000-8000-000000000001','c9000000-0000-4000-8000-000000000001'),
 ('b9000000-0000-4000-8000-000000000002','c9000000-0000-4000-8000-000000000002');
insert into public.atletas(id,nombre,apellido,telefono,telefono_emergencia,email,talla_playera,club,genero,fecha_nacimiento) values
 ('d9000000-0000-4000-8000-000000000001','Participante','Sintético','8685550333','8685550444','private-scope@example.invalid','M','Equipo privado','F','1990-01-01');
alter table public.inscripciones disable trigger actv_paid_folio_gate;
insert into public.inscripciones(id,atleta_id,evento_id,folio_asignado,monto_pagado,metodo_pago,paquete_comprado,usuario_id,kit_entregado,foto_evidencia) values
 ('e9000000-0000-4000-8000-000000000001','d9000000-0000-4000-8000-000000000001','b9000000-0000-4000-8000-000000000001','ORG-001',180,'efectivo','General','a9000000-0000-4000-8000-000000000002',true,'private-scope.jpg'),
 ('e9000000-0000-4000-8000-000000000002','d9000000-0000-4000-8000-000000000001','b9000000-0000-4000-8000-000000000002','OTHER-001',180,'efectivo','Especial','a9000000-0000-4000-8000-000000000002',false,null);
alter table public.inscripciones enable trigger actv_paid_folio_gate;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','a9000000-0000-4000-8000-000000000001',true);
select public.actv_correct_registration('e9000000-0000-4000-8000-000000000001',0,'f9000000-0000-4000-8000-000000000001','{"nombre":"Nombre corregido","telefono":"8685550999"}', 'Corrección sintética de identidad');

select set_config('request.jwt.claim.sub','a9000000-0000-4000-8000-000000000003',true);
do $$
declare row_value jsonb; roster jsonb; record_value jsonb; history jsonb; entry jsonb;
  race uuid:='b9000000-0000-4000-8000-000000000001';
  registration uuid:='e9000000-0000-4000-8000-000000000001';
begin
  roster:=public.actv_operations_roster(race,'Nombre corregido');
  assert (roster->>'total')::int=1;
  assert (roster->>'can_sell')::boolean=false;
  assert (roster->'stats') = '{"registrations":1,"attended":0}'::jsonb;
  row_value:=roster#>'{rows,0}';
  assert (row_value-array['id','folio_asignado','paquete_comprado','atletas','attended','can_mark_attendance'])='{}'::jsonb;
  assert row_value->'atletas'='{"nombre":"Nombre corregido","apellido":"Sintético","talla_playera":"M"}'::jsonb;
  assert row_value->>'folio_asignado'='ORG-001';
  assert row_value->>'paquete_comprado'='General';
  assert (row_value->>'can_mark_attendance')::boolean;
  assert (public.actv_operations_roster(race,'8685550999')->>'total')::int=0;
  assert (public.actv_operations_roster(race,'ORG-001')->>'total')::int=1;
  begin perform public.actv_operations_roster(race,p_filter=>'delivered'); raise exception 'Kit filter exposed'; exception when invalid_parameter_value then null; end;
  begin perform public.actv_operations_roster(race,p_sort=>'fecha_asc'); raise exception 'Creation-date sort exposed'; exception when invalid_parameter_value then null; end;
  record_value:=public.actv_registration_record(registration);
  assert record_value->'effective'='{"participant":{"nombre":"Nombre corregido","apellido":"Sintético","talla_playera":"M"},"package":{"name":"General"}}'::jsonb;
  assert (record_value-array['registration_id','event_id','folio','effective','attended','can_correct'])='{}'::jsonb;
  assert (record_value->>'can_correct')::boolean=false;
  history:=public.actv_attendance_history(registration);
  assert history=jsonb_build_object('registration_id',registration,'present',false,'can_correct',false);
  entry:=public.actv_organizer_attendance(race)#>'{registrations,0}';
  assert (entry-array['registration_id','folio','name','package','shirt_size','attended','can_mark_attendance'])='{}'::jsonb;
  assert entry->>'package'='General' and entry->>'shirt_size'='M';
  assert (entry->>'can_mark_attendance')::boolean;
  assert not exists(select from public.atletas where id='d9000000-0000-4000-8000-000000000001');
  assert not exists(select from public.inscripciones where id=registration);
  begin perform public.actv_operations_roster('b9000000-0000-4000-8000-000000000002'); raise exception 'Cross-race roster exposed'; exception when insufficient_privilege then null; end;
  begin perform public.actv_registration_record('e9000000-0000-4000-8000-000000000002'); raise exception 'Cross-race registration exposed'; exception when insufficient_privilege then null; end;
  begin perform public.actv_organizer_attendance('b9000000-0000-4000-8000-000000000002'); raise exception 'Cross-race attendance exposed'; exception when insufficient_privilege then null; end;
  begin perform public.actv_attendance_history('e9000000-0000-4000-8000-000000000002'); raise exception 'Cross-race attendance history exposed'; exception when insufficient_privilege then null; end;
  begin perform public.actv_participant_link_status(registration); raise exception 'Linking exposed'; exception when insufficient_privilege then null; end;
  begin perform public.actv_participant_refund_detail(p_registration_id=>registration); raise exception 'Refund exposed'; exception when insufficient_privilege then null; end;
  begin perform public.actv_sale_receipt(p_registration_id=>registration); raise exception 'Receipt exposed'; exception when insufficient_privilege then null; end;
  assert public.actv_record_attendance(race,registration);
  assert (public.actv_operations_roster(race)#>>'{rows,0,attended}')::boolean;
  assert not (public.actv_operations_roster(race)#>>'{rows,0,can_mark_attendance}')::boolean;
  assert public.actv_attendance_history(registration)=jsonb_build_object('registration_id',registration,'present',true,'can_correct',false);
end $$;

-- Assigned staff retains the existing detailed snapshot and audited history.
select set_config('request.jwt.claim.sub','a9000000-0000-4000-8000-000000000002',true);
do $$
declare r jsonb; race uuid:='b9000000-0000-4000-8000-000000000001'; registration uuid:='e9000000-0000-4000-8000-000000000001';
begin
  r:=public.actv_operations_roster(race,'8685550999');
  assert (r->>'can_sell')::boolean;
  assert r#>>'{rows,0,atletas,telefono}'='8685550999';
  assert r#>>'{rows,0,foto_evidencia}' is null and r#>>'{rows,0,evidence_state}'='restricted';
  assert (r#>>'{stats,kits}')::int=1;
  assert public.actv_registration_record(registration)#>>'{effective,participant,telefono}'='8685550999';
  assert jsonb_array_length(public.actv_registration_record(registration)->'corrections')=1;
  assert public.actv_attendance_history(registration)?'original_observation';
  assert public.actv_attendance_history(registration)?'corrections';
  assert exists(select from public.inscripciones where id=registration);
end $$;

select set_config('request.jwt.claim.sub','a9000000-0000-4000-8000-000000000001',true);
select public.actv_correct_attendance('e9000000-0000-4000-8000-000000000001',0,'f9000000-0000-4000-8000-000000000002',false,'Corrección sintética de asistencia');
select set_config('request.jwt.claim.sub','a9000000-0000-4000-8000-000000000003',true);
do $$ begin
  assert not (public.actv_operations_roster('b9000000-0000-4000-8000-000000000001')#>>'{rows,0,can_mark_attendance}')::boolean;
  begin perform public.actv_record_attendance('b9000000-0000-4000-8000-000000000001','e9000000-0000-4000-8000-000000000001'); raise exception 'Organizer accessed correction workflow'; exception when sqlstate 'P0002' then assert sqlerrm='Folio no vigente'; end;
end $$;

reset role;
rollback;
