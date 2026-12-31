begin;
create temp table custody_health_before as select
 (actv_payments.cash_custody_health(false)->>'overdue_tenders')::integer as overdue,
 (actv_payments.payment_health(false)#>>'{counts,refunded_without_eligible_folios}')::integer as refunded;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data) values
 ('a1840000-0000-4000-8000-000000000001','cash184-manager@example.invalid',now(),'{}','{}'),
 ('a1840000-0000-4000-8000-000000000002','cash184-cashier@example.invalid',now(),'{}','{}'),
 ('a1840000-0000-4000-8000-000000000003','cash184-relief@example.invalid',now(),'{}','{}');
insert into actv_payments.staff(user_id,role,all_events,active) values
 ('a1840000-0000-4000-8000-000000000001','manager',false,true),
 ('a1840000-0000-4000-8000-000000000002','cashier',false,true),
 ('a1840000-0000-4000-8000-000000000003','cashier',false,true);
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1,nombre_precio_1,cupo_maximo,folio_inicial) values
 ('b1840000-0000-4000-8000-000000000001','Synthetic cash custody',current_date+1,'ACTV','5K',100,'General',40,1);
insert into actv_payments.staff_events(user_id,event_id) select ('a1840000-0000-4000-8000-00000000000'||n)::uuid,'b1840000-0000-4000-8000-000000000001'::uuid from generate_series(2,3) n;
insert into public.atletas(id,nombre,apellido,telefono,telefono_emergencia,talla_playera) values
 ('d1840000-0000-4000-8000-000000000001','Synthetic','Custody','8685550100','8685550101','M'),
 ('d1840000-0000-4000-8000-000000000002','Synthetic','Refund','8685550102','8685550103','M');
update actv_payments.sales_control set paused=false;
-- A stale selection showed M; the canonical accepted snapshot must show L.
update public.atletas set talla_playera='L' where id='d1840000-0000-4000-8000-000000000001';
create temp table cash_fixture(id uuid,shift_id uuid); grant all on cash_fixture to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','a1840000-0000-4000-8000-000000000002',true);
insert into cash_fixture select (public.actv_create_staff_order('b1840000-0000-4000-8000-000000000001',gen_random_uuid(),'cash','[{"athlete_id":"d1840000-0000-4000-8000-000000000001","package":1}]',false)->>'order_id')::uuid,(public.actv_open_shift(0)->>'id')::uuid;
do $$ declare o uuid; s uuid; begin
 select id,shift_id into o,s from cash_fixture;
 assert (public.actv_staff_order_review(o)->'items'->0->>'shirt_size')='L';
 assert (public.actv_staff_order_review(o)->'items'->0->>'participant_name')='Synthetic Custody';
 assert (public.actv_staff_order_review(o)->'items'->0->>'package')='General';
 assert (public.actv_staff_order_review(o)->>'amount')::numeric=10000;
 begin perform public.actv_confirm_cash(o,s,15000); raise exception 'unexpected unprepared issuance'; exception when raise_exception then assert sqlerrm='Prepara la recepción antes de recibir efectivo'; end;
 assert public.actv_prepare_cash_tender(o,s,15000)->>'state'='prepared';
 assert public.actv_prepare_cash_tender(o,s,15000)->>'state'='prepared';
 begin perform public.actv_prepare_cash_tender(o,s,16000); raise exception 'unexpected modification'; exception when raise_exception then assert sqlerrm='Recepción preparada con otros datos'; end;
 begin perform public.actv_cancel_cash(o); raise exception 'unexpected cancellation'; exception when raise_exception then assert sqlerrm='Recepción pendiente: requiere resolución por administrador'; end;
end $$;
reset role;
-- Later directory edits must not alter the accepted order snapshot.
update public.atletas set talla_playera='S' where id='d1840000-0000-4000-8000-000000000001';
update actv_payments.orders set expires_at=now()-interval '1 hour' where id=(select id from cash_fixture);
do $$ begin
 assert (actv_payments.cash_custody_health(false)->>'overdue_tenders')::integer=(select overdue+1 from custody_health_before);
 perform actv_payments.observe_payment_health(false,false);
 assert exists(select from actv_payments.health_samples where not live_mode and 'cash_custody_attention'=any(signals));
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','a1840000-0000-4000-8000-000000000002',true);
do $$ begin assert (public.actv_staff_order_review((select id from cash_fixture))->'items'->0->>'shirt_size')='L'; begin perform public.actv_confirm_cash((select id from cash_fixture),(select shift_id from cash_fixture),15000); raise exception 'unexpected issuance'; exception when raise_exception then assert sqlerrm='Pedido vencido o cerrado'; end; end $$;
select set_config('request.jwt.claim.sub','a1840000-0000-4000-8000-000000000003',true);
do $$ begin begin perform public.actv_staff_order_review((select id from cash_fixture)); raise exception 'unexpected personal details'; exception when insufficient_privilege then null; end; assert public.actv_cash_incident_status((select id from cash_fixture))->>'custody'='prepared'; begin perform public.actv_resolve_cash_tender_checked((select id from cash_fixture),'returned',15000,'Relief attempted resolution',null); raise exception 'unexpected relief resolution'; exception when insufficient_privilege then null; end; end $$;
reset role;
update actv_payments.staff set active=false where user_id='a1840000-0000-4000-8000-000000000002';
set local role authenticated;
select set_config('request.jwt.claim.sub','a1840000-0000-4000-8000-000000000001',true);
do $$ declare o uuid; s uuid; revision uuid; begin
 select id,shift_id into o,s from cash_fixture;
 assert exists(select 1 from jsonb_array_elements(public.actv_cash_incident_desk()->'orders') r where r->>'order_id'=o::text);
 begin perform public.actv_emergency_close_cash_shift(s,0,'Custody pending'); raise exception 'unexpected shift close'; exception when raise_exception then assert sqlerrm='Resuelve recepciones y devoluciones pendientes antes del corte'; end;
 -- Even a manager using the old client may not bypass the revision check.
 begin perform public.actv_resolve_cash_tender(o,'retained',10000,'Unchecked old client');
 raise exception 'unexpected unchecked resolution'; exception when insufficient_privilege then null; end;
 select (r->>'custody_revision')::uuid into revision from jsonb_array_elements(public.actv_cash_incident_desk()->'orders') r where r->>'order_id'=o::text;
 assert revision is not null;
 assert public.actv_resolve_cash_tender_checked(o,'retained',10000,'Counted net money physically retained',revision)->>'state'='pending';
 assert exists(select 1 from jsonb_array_elements(public.actv_cash_incident_desk()->'orders') r
   where r->>'order_id'=o::text and r->>'tendered'='15000' and r->>'retained_amount'='10000'
   and r->>'custody_revision' is not null and r->>'custody_recorded_at' is not null);
 begin perform public.actv_resolve_cash_tender_checked(o,'returned',10000,'Stale manager',null);
 raise exception 'unexpected stale resolution'; exception when sqlstate 'PT409' then null; end;
 select (r->>'custody_revision')::uuid into revision from jsonb_array_elements(public.actv_cash_incident_desk()->'orders') r where r->>'order_id'=o::text;
 begin perform public.actv_resolve_cash_tender_checked(o,'returned',9000,'Wrong amount',revision); raise exception 'unexpected partial return'; exception when raise_exception then assert sqlerrm='Confirma la devolución de todo el efectivo retenido'; end;
 begin
   assert public.actv_resolve_cash_tender_checked(o,'returned',10000,'Net money returned to payer',revision)->>'state'='closed';
   assert public.actv_resolve_cash_tender_checked(o,'returned',10000,'Net money returned to payer',revision)->>'state'='closed';
 end;
 assert (public.actv_emergency_close_cash_shift(s,0,'Operator revoked after incident resolved')->>'variance')::int=0;
end $$;
reset role;
do $$ declare o uuid; s uuid; begin
 select id,shift_id into o,s from cash_fixture;
 assert not exists(select 1 from actv_payments.captures where order_id=o);
 assert not exists(select 1 from actv_payments.items i join public.inscripciones r on r.actv_order_item_id=i.id where i.order_id=o);
 assert (select count(*) from actv_payments.cash_custody_audit where order_id=o and action='returned')=1;
 assert (select count(*) from actv_payments.cash_custody_audit where shift_id=s and action='emergency_close')=1;
 assert (actv_payments.cash_custody_health(false)->>'overdue_tenders')::integer=(select overdue from custody_health_before);
end $$;
-- Independent paid-order path, preauthorization of cash refund and manager
-- reload: a refundable entitlement and drawer funds are reserved first.
create temp table refund_fixture(id uuid,shift_id uuid,request_id uuid,item_id uuid);grant all on refund_fixture to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','a1840000-0000-4000-8000-000000000001',true);
do $$ declare o uuid; s uuid; i uuid; r uuid:=gen_random_uuid(); d jsonb; begin
 s:=(public.actv_open_shift(0)->>'id')::uuid;
 o:=(public.actv_create_staff_order('b1840000-0000-4000-8000-000000000001',gen_random_uuid(),'cash','[{"athlete_id":"d1840000-0000-4000-8000-000000000002","package":1}]',false)->>'order_id')::uuid;
 perform public.actv_prepare_cash_tender(o,s,10000); assert public.actv_confirm_cash(o,s,10000)->>'state'='issued';
 d:=public.actv_participant_refund_detail(o,null); i:=(d->'items'->0->>'id')::uuid;
 begin perform public.actv_cash_participant_refund(o,r,array[i],'Unprepared refund',true,s,true); raise exception 'unexpected disbursement'; exception when raise_exception then assert sqlerrm='Prepara la devolución antes de entregar efectivo'; end;
 assert public.actv_prepare_cash_refund(o,r,array[i],'Prepared refund',true,s)->>'status'='requested';
 assert exists(select 1 from jsonb_array_elements(public.actv_prepared_cash_refunds(o)) x where x->>'request_id'=r::text);
 begin perform public.actv_close_shift(s,10000); raise exception 'unexpected shift close'; exception when raise_exception then assert sqlerrm='Resuelve recepciones y devoluciones pendientes antes del corte'; end;
 insert into refund_fixture values(o,s,r,i);
end $$;
reset role;
do $$ begin
 assert not exists(select 1 from actv_payments.cash_refund_movements where request_id=(select request_id from refund_fixture));
 begin perform actv_payments.bind_cash_shift((select shift_id from refund_fixture),true); raise exception 'unexpected mixed mode'; exception when raise_exception then assert sqlerrm='Turno cerrado o correspondiente a otro entorno'; end;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','a1840000-0000-4000-8000-000000000001',true);
do $$ declare r uuid; s uuid; begin
 select request_id,shift_id into r,s from refund_fixture;
 assert public.actv_resolve_prepared_cash_refund(r,true,'Physically verified disbursement')->>'status'='succeeded';
 assert public.actv_resolve_prepared_cash_refund(r,true,'Physically verified disbursement')->>'status'='succeeded';
 assert (public.actv_close_shift(s,0)->>'variance')::int=0;
end $$;
reset role;
do $$ declare h jsonb; begin
 assert (select count(*) from actv_payments.cash_refund_movements where request_id=(select request_id from refund_fixture))=1;
 h:=actv_payments.payment_health(false);
 assert (h#>>'{counts,refunded_without_eligible_folios}')::integer=(select refunded+1 from custody_health_before);
 assert not exists(select from jsonb_array_elements(h->'captured_without_eligible_folios') x where (x->>'order_id')::uuid=(select id from refund_fixture));
end $$;
-- A different bill before receiving cash is a revision, never another order.
savepoint before_tender_change;
update actv_payments.staff set active=true where user_id='a1840000-0000-4000-8000-000000000002';
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1,nombre_precio_1,cupo_maximo,folio_inicial)
 values('b1840000-0000-4000-8000-000000000003','Synthetic retender',current_date+1,'ACTV','5K',500,'General',10,1);
insert into actv_payments.staff_events(user_id,event_id)
 select ('a1840000-0000-4000-8000-00000000000'||n)::uuid,'b1840000-0000-4000-8000-000000000003'::uuid from generate_series(2,3) n;
set local role authenticated;
select set_config('request.jwt.claim.sub','a1840000-0000-4000-8000-000000000003',true);
do $$
declare
 o uuid; s uuid; rev timestamptz; current_intent jsonb;
begin
 s:=(public.actv_open_shift(0)->>'id')::uuid;
 o:=(public.actv_create_staff_order('b1840000-0000-4000-8000-000000000003',gen_random_uuid(),'cash',
 '[{"athlete_id":"d1840000-0000-4000-8000-000000000001","package":1}]',false)->>'order_id')::uuid;
 rev:=(public.actv_prepare_cash_tender(o,s,100000)->>'prepared_at')::timestamptz;
 assert rev is not null;
 perform set_config('request.jwt.claim.sub','a1840000-0000-4000-8000-000000000002',true);
 begin perform public.actv_change_cash_tender(o,s,100000,60000,rev,true);
  raise exception 'Another cashier changed the tender'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','a1840000-0000-4000-8000-000000000003',true);
 begin perform public.actv_change_cash_tender(o,s,100000,60000,rev,false);
  raise exception 'Cash custody guard failed'; exception when raise_exception then assert sqlerrm like 'Si recibiste%'; end;
 begin perform public.actv_change_cash_tender(o,s,100000,45000,rev,true);
  raise exception 'Insufficient tender accepted'; exception when raise_exception then assert sqlerrm like 'Efectivo insuficiente%'; end;
 current_intent:=public.actv_change_cash_tender(o,s,100000,60000,rev,true);
 assert (current_intent->>'tendered')::bigint=60000 and current_intent->>'collection_allowed'='true';
 assert (current_intent->>'prepared_at')::timestamptz=rev;
 assert public.actv_prepare_cash_tender(o,s,60000)->>'collection_allowed'='false';
 begin perform public.actv_change_cash_tender(o,s,100000,70000,rev,true);
  raise exception 'Stale tender changed'; exception when sqlstate 'PT409' then null; end;
 begin perform public.actv_change_cash_tender(o,s,60000,100000,rev,true);
  raise exception 'Stale confirmation could match'; exception when raise_exception then assert sqlerrm like 'Importe ya preparado%'; end;
 begin perform public.actv_confirm_cash(o,s,100000);
  raise exception 'Stale amount captured'; exception when raise_exception then assert sqlerrm like 'Recepción requiere revisión%'; end;
 assert public.actv_confirm_cash(o,s,60000)->>'state'='issued';
 assert public.actv_confirm_cash(o,s,60000)->>'state'='issued';
 begin perform public.actv_change_cash_tender(o,s,60000,70000,rev,true);
  raise exception 'Captured tender changed'; exception when sqlstate 'PT409' then null; end;
end $$;
reset role;
do $$ begin
 assert (select count(*) from actv_payments.captures c join actv_payments.orders o on c.order_id=o.id
         where o.event_id='b1840000-0000-4000-8000-000000000003' and c.amount=50000 and c.tendered=60000)=1;
 assert (select array_agg(a.amount order by a.recorded_at) from actv_payments.cash_custody_audit a
         join actv_payments.orders o on a.order_id=o.id
         where o.event_id='b1840000-0000-4000-8000-000000000003')=array[100000,60000,60000]::bigint[];
end $$;
rollback to before_tender_change;

-- Existing held orders must not start collecting cash after a pause/cancel.
-- A prepared tender survives cancellation and records money already received.
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1,nombre_precio_1,cupo_maximo,folio_inicial) values
 ('b1840000-0000-4000-8000-000000000002','Synthetic cancelled custody',current_date+1,'ACTV','5K',100,'General',40,1);
set local role authenticated;
select set_config('request.jwt.claim.sub','a1840000-0000-4000-8000-000000000001',true);
do $$ declare first_order uuid; late_order uuid; s uuid; response jsonb; race uuid:='b1840000-0000-4000-8000-000000000002'; begin
 s:=(public.actv_open_shift(0)->>'id')::uuid;
 first_order:=(public.actv_create_staff_order(race,gen_random_uuid(),'cash','[{"athlete_id":"d1840000-0000-4000-8000-000000000001","package":1}]',false)->>'order_id')::uuid;
 late_order:=(public.actv_create_staff_order(race,gen_random_uuid(),'cash','[{"athlete_id":"d1840000-0000-4000-8000-000000000002","package":1}]',false)->>'order_id')::uuid;
 assert public.actv_prepare_cash_tender(first_order,s,10000)->>'collection_allowed'='true';
 perform public.actv_set_sales_pause(true,'Synthetic temporary pause');
 begin perform public.actv_prepare_cash_tender(late_order,s,10000); raise exception 'unexpected tender'; exception when raise_exception then assert sqlerrm='Ventas pausadas. No recibas efectivo'; end;
 perform public.actv_set_sales_pause(false,'Synthetic temporary resume');
 perform public.actv_transition_event(race,0,gen_random_uuid(),'cancel','Synthetic race cancelled','Synthetic cancellation');
 begin perform public.actv_prepare_cash_tender(late_order,s,10000); raise exception 'unexpected tender'; exception when raise_exception then assert sqlerrm='Ventas de esta carrera pausadas. No recibas efectivo'; end;
 assert public.actv_prepare_cash_tender(first_order,s,10000)->>'collection_allowed'='false';
 response:=public.actv_confirm_cash(first_order,s,10000);
 assert response->>'state'='review' and jsonb_array_length(response->'registrations')=0;
 assert public.actv_confirm_cash(first_order,s,10000)=response;
 assert public.actv_cash_incident_status(late_order)->>'custody' is null;
end $$;
reset role;
rollback;
