begin;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data) values
 ('a1860000-0000-4000-8000-000000000001','kit186-manager@example.invalid',now(),'{}','{}'),
 ('a1860000-0000-4000-8000-000000000002','kit186-cashier@example.invalid',now(),'{}','{}');
insert into actv_payments.staff(user_id,role,all_events,active) values
 ('a1860000-0000-4000-8000-000000000001','manager',false,true),('a1860000-0000-4000-8000-000000000002','cashier',true,true);
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1) values
 ('b1860000-0000-4000-8000-000000000001','Synthetic Kit race one',current_date,'Synthetic','5K',150),
 ('b1860000-0000-4000-8000-000000000002','Synthetic Kit race two',current_date,'Synthetic','5K',150);
insert into public.atletas(id,nombre,apellido,telefono,telefono_emergencia,talla_playera) values
 ('d1860000-0000-4000-8000-000000000001','Kit','Runner','8685550100','8685550101','M');
alter table public.inscripciones disable trigger actv_paid_folio_gate;
insert into public.inscripciones(id,atleta_id,evento_id,folio_asignado,monto_pagado,metodo_pago,kit_entregado,foto_evidencia) values
 ('e1860000-0000-4000-8000-000000000001','d1860000-0000-4000-8000-000000000001','b1860000-0000-4000-8000-000000000001','01',150,'efectivo',true,'actv-evidence:f1860000-0000-4000-8000-000000000001'),
 ('e1860000-0000-4000-8000-000000000002','d1860000-0000-4000-8000-000000000001','b1860000-0000-4000-8000-000000000002','01',150,'efectivo',false,null),
 ('e1860000-0000-4000-8000-000000000003','d1860000-0000-4000-8000-000000000001','b1860000-0000-4000-8000-000000000001','010',150,'efectivo',false,null);
alter table public.inscripciones enable trigger actv_paid_folio_gate;
insert into actv_payments.kit_evidence(id,registration_id,event_id,object_path,state,actor_id,requested_at,committed_at) values
 ('f1860000-0000-4000-8000-000000000001','e1860000-0000-4000-8000-000000000001','b1860000-0000-4000-8000-000000000001','kit186-original.jpg','committed','a1860000-0000-4000-8000-000000000002',now(),now()),
 ('f1860000-0000-4000-8000-000000000002','e1860000-0000-4000-8000-000000000001','b1860000-0000-4000-8000-000000000001','kit186-pending.jpg','reserved','a1860000-0000-4000-8000-000000000002',now(),null);
insert into storage.objects(bucket_id,name) values ('evidencias_kits','kit186-original.jpg'),('evidencias_kits','kit186-pending.jpg');
update actv_payments.staff set all_events=false where user_id='a1860000-0000-4000-8000-000000000002';
insert into actv_payments.staff_events(user_id,event_id,issue_kit)
 values ('a1860000-0000-4000-8000-000000000002','b1860000-0000-4000-8000-000000000001',true),
        ('a1860000-0000-4000-8000-000000000002','b1860000-0000-4000-8000-000000000002',false);
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','a1860000-0000-4000-8000-000000000002',true);
do $$ declare race constant uuid:='b1860000-0000-4000-8000-000000000001'; reg constant uuid:='e1860000-0000-4000-8000-000000000001'; result jsonb; begin
 result:=public.actv_operations_roster(race,'ACTV1|'||race||'|'||reg);
 assert (result->>'total')::int=1 and result#>>'{rows,0,id}'=reg::text;
 assert public.actv_operations_roster(race,'01')->>'total'='2';
 assert public.actv_operations_roster_scan(race,'ACTV1|'||race||'|'||reg)->'rows'=result->'rows';
 assert public.actv_operations_roster_scan(race,'ACTV1|'||race||'|'||reg)->>'stats' is null;
 assert public.actv_operations_roster_scan(race,'ACTV1|'||race||'|'||reg)->>'total'='1';
 begin perform public.actv_operations_roster('b1860000-0000-4000-8000-000000000002','ACTV1|'||race||'|'||reg);
 raise exception 'Wrong-race receipt code accepted'; exception when sqlstate '22023' then null; end;
 begin perform public.actv_correct_kit_delivery(race,reg,'aa860000-0000-4000-8000-000000000001','reset','Synthetic physical verification',true,'actv-evidence:f1860000-0000-4000-8000-000000000001',null);
 raise exception 'Cashier changed kit custody'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','a1860000-0000-4000-8000-000000000001',true);
do $$ declare race constant uuid:='b1860000-0000-4000-8000-000000000001'; reg constant uuid:='e1860000-0000-4000-8000-000000000001'; req constant uuid:='aa860000-0000-4000-8000-000000000001'; next_req constant uuid:='aa860000-0000-4000-8000-000000000002'; result jsonb; begin
 result:=public.actv_correct_kit_delivery(race,reg,req,'reset','Synthetic kit returned to ACTV',true,'actv-evidence:f1860000-0000-4000-8000-000000000001',null);
 assert (result->>'recorded')::boolean;
 assert public.actv_correct_kit_delivery(race,reg,req,'reset','Synthetic kit returned to ACTV',true,'actv-evidence:f1860000-0000-4000-8000-000000000001',null)=result;
 result:=public.actv_operations_roster(race,'ACTV1|'||race||'|'||reg);
 assert result#>>'{rows,0,kit_entregado}'='false' and result#>>'{rows,0,kit_revision}'=req::text;
 begin perform public.actv_correct_kit_delivery(race,reg,next_req,'confirm_without_photo','Synthetic verified physical handoff',false,null,null);
 raise exception 'Stale custody revision accepted'; exception when sqlstate 'PT409' then null; end;
 begin perform public.actv_correct_kit_delivery(race,reg,next_req,'confirm_without_photo','Synthetic verified physical handoff',false,null,req);
 raise exception 'Unknown historical payment bypassed manager approval'; exception when check_violation then null; end;
 assert result#>>'{rows,0,kit_pickup_allowed}'='false' and result#>>'{rows,0,kit_legacy_review_allowed}'='true';
 perform public.actv_correct_kit_delivery(race,reg,'aa860000-0000-4000-8000-000000000003','approve_legacy_pickup','Synthetic independent payment and holder evidence',false,null,req);
 result:=public.actv_operations_roster_scan(race,'ACTV1|'||race||'|'||reg);
 assert result#>>'{rows,0,kit_pickup_allowed}'='true' and result#>>'{rows,0,kit_legacy_approved}'='true';
 perform public.actv_correct_kit_delivery(race,reg,next_req,'confirm_without_photo','Synthetic verified physical handoff',false,null,'aa860000-0000-4000-8000-000000000003');
 result:=public.actv_operations_roster(race,'ACTV1|'||race||'|'||reg);
 assert result#>>'{rows,0,kit_entregado}'='true' and result#>>'{rows,0,kit_exception}'='true';
 assert jsonb_array_length(public.actv_kit_delivery_history(race,reg))=3;
 assert public.actv_evidence_storage_access('kit186-original.jpg',false);
end $$;
select set_config('request.jwt.claim.sub','a1860000-0000-4000-8000-000000000002',true);
do $$ begin
 assert not public.actv_evidence_storage_access('kit186-original.jpg',false);
 begin perform public.actv_kit_delivery_history('b1860000-0000-4000-8000-000000000001','e1860000-0000-4000-8000-000000000001'); raise exception 'Cashier obtained custody audit'; exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
 assert (select superseded_at is not null and state='committed' from actv_payments.kit_evidence where id='f1860000-0000-4000-8000-000000000001');
 assert (select state='rejected' from actv_payments.kit_evidence where id='f1860000-0000-4000-8000-000000000002');
 assert exists(select 1 from storage.objects where bucket_id='evidencias_kits' and name='kit186-original.jpg');
 assert (select count(*) from actv_payments.kit_delivery_audit where registration_id='e1860000-0000-4000-8000-000000000001')=3;
 assert public.actv_kit_evidence('a1860000-0000-4000-8000-000000000002','e1860000-0000-4000-8000-000000000001','f1860000-0000-4000-8000-000000000001','status')->>'state'='superseded';
 begin perform public.actv_kit_evidence('a1860000-0000-4000-8000-000000000002','e1860000-0000-4000-8000-000000000003',gen_random_uuid(),'reserve');
 raise exception 'Unknown historical payment accepted for normal handover'; exception when check_violation then null; end;
 insert into actv_payments.kit_evidence(id,registration_id,event_id,object_path,actor_id,requested_at,state)
 values('f1860000-0000-4000-8000-000000000003','e1860000-0000-4000-8000-000000000003','b1860000-0000-4000-8000-000000000001','kit186-old-pending.jpg','a1860000-0000-4000-8000-000000000002',now(),'reserved');
 assert public.actv_kit_evidence('a1860000-0000-4000-8000-000000000002','e1860000-0000-4000-8000-000000000003','f1860000-0000-4000-8000-000000000003','finalize')->>'state'='rejected';
end $$;
rollback;
