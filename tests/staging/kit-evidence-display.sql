begin;

insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data) values
 ('aa650000-0000-4000-8000-000000000001','evidence-display-staff@example.invalid',now(),'{}','{}'),
 ('aa650000-0000-4000-8000-000000000002','evidence-display-owner@example.invalid',now(),'{}','{}'),
 ('aa650000-0000-4000-8000-000000000003','evidence-display-other@example.invalid',now(),'{}','{}');
insert into actv_payments.staff(user_id,role) values
 ('aa650000-0000-4000-8000-000000000001','cashier');
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1) values
 ('bb650000-0000-4000-8000-000000000001','Evidence display race',current_date,'Synthetic','5K',150),
 ('bb650000-0000-4000-8000-000000000002','Other evidence race',current_date,'Synthetic','5K',150);
insert into actv_payments.staff_events(user_id,event_id) values
 ('aa650000-0000-4000-8000-000000000001','bb650000-0000-4000-8000-000000000001');
insert into actv_payments.organizers(id,name) values ('cc650000-0000-4000-8000-000000000001','Evidence display organizer');
insert into actv_payments.members(organizer_id,user_id) values
 ('cc650000-0000-4000-8000-000000000001','aa650000-0000-4000-8000-000000000002');
insert into actv_payments.events(event_id,organizer_id) values
 ('bb650000-0000-4000-8000-000000000001','cc650000-0000-4000-8000-000000000001');
insert into public.atletas(id,nombre,apellido,telefono,telefono_emergencia,talla_playera) values
 ('dd650000-0000-4000-8000-000000000001','Evidence','Synthetic','8685550991','8685550992','M');

alter table public.inscripciones disable trigger actv_paid_folio_gate;
insert into public.inscripciones(id,atleta_id,evento_id,folio_asignado,monto_pagado,metodo_pago,kit_entregado,foto_evidencia) values
 ('ee650000-0000-4000-8000-000000000001','dd650000-0000-4000-8000-000000000001','bb650000-0000-4000-8000-000000000001','01',150,'efectivo',true,'actv-evidence:ff650000-0000-4000-8000-000000000001'),
 ('ee650000-0000-4000-8000-000000000002','dd650000-0000-4000-8000-000000000001','bb650000-0000-4000-8000-000000000001','02',150,'efectivo',true,'legacy-fixture-adopted.jpg'),
 ('ee650000-0000-4000-8000-000000000003','dd650000-0000-4000-8000-000000000001','bb650000-0000-4000-8000-000000000001','03',150,'efectivo',true,'legacy-fixture-missing.jpg'),
 ('ee650000-0000-4000-8000-000000000004','dd650000-0000-4000-8000-000000000001','bb650000-0000-4000-8000-000000000001','04',150,'efectivo',true,'legacy-fixture-duplicate.jpg'),
 ('ee650000-0000-4000-8000-000000000005','dd650000-0000-4000-8000-000000000001','bb650000-0000-4000-8000-000000000001','05',150,'efectivo',true,'legacy-fixture-unmapped.jpg'),
 ('ee650000-0000-4000-8000-000000000006','dd650000-0000-4000-8000-000000000001','bb650000-0000-4000-8000-000000000001','06',150,'efectivo',true,null),
 ('ee650000-0000-4000-8000-000000000007','dd650000-0000-4000-8000-000000000001','bb650000-0000-4000-8000-000000000002','07',150,'efectivo',true,'legacy-fixture-duplicate.jpg');
alter table public.inscripciones enable trigger actv_paid_folio_gate;

insert into actv_payments.kit_evidence(id,registration_id,event_id,object_path,state,legacy,legacy_reference,actor_id,requested_at,committed_at) values
 ('ff650000-0000-4000-8000-000000000001','ee650000-0000-4000-8000-000000000001','bb650000-0000-4000-8000-000000000001','new-fixture-private.jpg','committed',false,null,'aa650000-0000-4000-8000-000000000001',now(),now()),
 ('ff650000-0000-4000-8000-000000000002','ee650000-0000-4000-8000-000000000002','bb650000-0000-4000-8000-000000000001','adopted-fixture-private.jpg','committed',true,'legacy-fixture-adopted.jpg',null,null,null),
 ('ff650000-0000-4000-8000-000000000003','ee650000-0000-4000-8000-000000000003','bb650000-0000-4000-8000-000000000001','missing-fixture-private.jpg','committed',true,'legacy-fixture-missing.jpg',null,null,null),
 ('ff650000-0000-4000-8000-000000000004','ee650000-0000-4000-8000-000000000004','bb650000-0000-4000-8000-000000000001','duplicate-fixture-private.jpg','committed',true,'legacy-fixture-duplicate.jpg',null,null,null);
insert into storage.objects(bucket_id,name) values
 ('evidencias_kits','new-fixture-private.jpg'),('evidencias_kits','adopted-fixture-private.jpg'),('evidencias_kits','duplicate-fixture-private.jpg');

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','aa650000-0000-4000-8000-000000000001',true);
do $$
declare race constant uuid:='bb650000-0000-4000-8000-000000000001'; result jsonb;
begin
  result:=public.actv_operations_roster(race,p_filter=>'delivered');
  assert (result->>'can_issue_kit')::boolean=false;
  assert not exists(select from jsonb_array_elements(result->'rows') row
    where row->>'foto_evidencia' is not null or row->>'evidence_state'<>'restricted');
  assert not public.actv_evidence_storage_access('new-fixture-private.jpg',false);
  begin perform public.actv_set_kit_access(auth.uid(),race,true);
    raise exception 'Self-grant accepted'; exception when insufficient_privilege then null; end;
end $$;
reset role;
insert into actv_payments.staff(user_id,role) values ('aa650000-0000-4000-8000-000000000003','manager');
set local role authenticated;
select set_config('request.jwt.claim.sub','aa650000-0000-4000-8000-000000000003',true);
do $$ declare race constant uuid:='bb650000-0000-4000-8000-000000000001'; result jsonb; begin
  assert public.actv_set_kit_access('aa650000-0000-4000-8000-000000000001',race,true);
  perform public.actv_set_staff_access('aa650000-0000-4000-8000-000000000001','Caja','', 'Cajero',array[race],true);
  perform public.actv_set_staff_access('aa650000-0000-4000-8000-000000000001','Caja','555', 'Cajero',array[race],true);
  result:=public.actv_operations_roster(race,p_filter=>'delivered');
  assert (select jsonb_agg(row->>'evidence_state') from jsonb_array_elements(result->'rows') row)
    ='["confirmed","confirmed","missing","ambiguous","historical_reference","none"]'::jsonb;
  assert result#>>'{rows,1,foto_evidencia}'='legacy-fixture-adopted.jpg';
  assert result::text not like '%-fixture-private.jpg%';
  assert public.actv_operations_roster(race,p_offset=>2,p_limit=>1)#>>'{rows,0,evidence_state}'='missing';
  perform set_config('request.jwt.claim.sub','aa650000-0000-4000-8000-000000000001',true);
  assert (public.actv_operations_roster(race)->>'can_issue_kit')::boolean;
  assert not public.actv_evidence_storage_access('new-fixture-private.jpg',false);
  perform set_config('request.jwt.claim.sub','aa650000-0000-4000-8000-000000000003',true);
  assert not public.actv_set_kit_access('aa650000-0000-4000-8000-000000000001',race,false);
  perform set_config('request.jwt.claim.sub','aa650000-0000-4000-8000-000000000001',true);
  assert not (public.actv_operations_roster(race)->>'can_issue_kit')::boolean;
  begin perform public.actv_operations_roster('bb650000-0000-4000-8000-000000000002');
    raise exception 'Unassigned race exposed'; exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claim.sub','aa650000-0000-4000-8000-000000000002',true);
do $$
declare result jsonb;
begin
  result:=public.actv_operations_roster('bb650000-0000-4000-8000-000000000001');
  assert (result->>'total')::int=6;
  assert not exists(select from jsonb_array_elements(result->'rows') row where row?'evidence_state' or row?'foto_evidencia');
  assert result::text not like '%fixture-private%' and result::text not like '%legacy-fixture%';
end $$;

select set_config('request.jwt.claim.sub','aa650000-0000-4000-8000-000000000003',true);
do $$ declare
  race uuid:='bb650000-0000-4000-8000-000000000001';
  cashier uuid:='aa650000-0000-4000-8000-000000000001';
begin
  assert public.actv_set_kit_access(cashier,race,true);
  perform public.actv_set_staff_access(cashier,'Caja','555','Cajero','{}',true);
  perform public.actv_set_staff_access(cashier,'Caja','555','Cajero',array[race],true);
end $$;
reset role;
do $$ begin
  assert not exists(select from actv_payments.staff_events where user_id='aa650000-0000-4000-8000-000000000001' and issue_kit);
  assert exists(select from actv_payments.staff_audit where before_state->'kit_events'=
    '["bb650000-0000-4000-8000-000000000001"]'::jsonb and after_state->'kit_events'='[]'::jsonb);
end $$;
delete from actv_payments.staff where user_id='aa650000-0000-4000-8000-000000000003';
set local role authenticated;
select set_config('request.jwt.claim.sub','aa650000-0000-4000-8000-000000000003',true);
do $$ begin
  begin perform public.actv_operations_roster('bb650000-0000-4000-8000-000000000001');
    raise exception 'Unrelated account exposed'; exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
