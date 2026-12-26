begin;

insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data)
values
  ('aa000000-0000-4000-8000-000000000001','admin@example.invalid',now(),'{}','{}'),
  ('aa000000-0000-4000-8000-000000000002','cashier@example.invalid',now(),'{}','{"actv_staff_identity":true}'),
  ('aa000000-0000-4000-8000-000000000003','runner@example.invalid',now(),'{"rol":"Administrador"}','{}'),
  ('aa000000-0000-4000-8000-000000000004','organizer@example.invalid',now(),'{}','{}'),
  ('aa000000-0000-4000-8000-000000000005','moderator@example.invalid',now(),'{}','{"actv_staff_identity":true}');

insert into actv_payments.staff(user_id,role) values ('aa000000-0000-4000-8000-000000000001','manager');
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1)
values ('bb000000-0000-4000-8000-000000000001','Carrera asignada',current_date+8,'ACTV','5 km',120),
       ('bb000000-0000-4000-8000-000000000002','Otra carrera',current_date+9,'ACTV','5 km',120);
insert into actv_payments.organizers(id,name) values ('cc000000-0000-4000-8000-000000000001','Organizador sintético');
insert into actv_payments.members(organizer_id,user_id)
values ('cc000000-0000-4000-8000-000000000001','aa000000-0000-4000-8000-000000000004');
insert into actv_payments.events(event_id,organizer_id,online_enabled,slug)
values ('bb000000-0000-4000-8000-000000000001','cc000000-0000-4000-8000-000000000001',true,'rls-calendar-open');
insert into actv_payments.accounts(organizer_id,live_mode,account_id,ready)
values ('cc000000-0000-4000-8000-000000000001',false,'acct_RLSCalendar',true);

-- Model retained registrations inside this rolled-back fixture. Re-enable
-- the paid-folio gate before switching to any client role.
alter table public.inscripciones disable trigger actv_paid_folio_gate;
insert into public.inscripciones(id,evento_id,folio_asignado,monto_pagado,metodo_pago)
values ('ff000000-0000-4000-8000-000000000001','bb000000-0000-4000-8000-000000000001','RLS-1',100,'efectivo'),
       ('ff000000-0000-4000-8000-000000000002','bb000000-0000-4000-8000-000000000002','RLS-2',100,'efectivo');
alter table public.inscripciones enable trigger actv_paid_folio_gate;
insert into actv_payments.kit_evidence(registration_id,event_id,object_path,state,legacy)
values ('ff000000-0000-4000-8000-000000000001','bb000000-0000-4000-8000-000000000001','rls-private.jpg','committed',true);
insert into storage.objects(bucket_id,name) values ('evidencias_kits','rls-private.jpg');

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','aa000000-0000-4000-8000-000000000001',true);
select public.actv_set_staff_access('aa000000-0000-4000-8000-000000000002','Caja','','Cajero',
  array['bb000000-0000-4000-8000-000000000001']::uuid[]);
select public.actv_set_staff_access('aa000000-0000-4000-8000-000000000005','Moderación','','Moderador',
  array['bb000000-0000-4000-8000-000000000002']::uuid[]);
insert into public.actv_community_events(name,event_date,linked_event_id,flyer_path,published)
values ('Ficha visible',current_date+8,'bb000000-0000-4000-8000-000000000001','dd000000-0000-4000-8000-000000000001.png',true),
       ('Ficha privada',current_date+9,null,'dd000000-0000-4000-8000-000000000002.png',false);
insert into public.actv_community_events(name,event_date,published)
values ('Ficha comunitaria sin contrato',current_date+9,true);
insert into storage.objects(bucket_id,name) values
  ('calendar-flyers','dd000000-0000-4000-8000-000000000001.png'),
  ('calendar-flyers','dd000000-0000-4000-8000-000000000002.png');
insert into public.clientes(id,nombre_completo)
  values ('ee000000-0000-4000-8000-000000000001','Cliente sintético');
do $$ begin
  assert exists (select from public.clientes where id='ee000000-0000-4000-8000-000000000001');
end $$;

-- Publication is independent from contract, and the public checkout link
-- follows the same sales gate used by new orders.
select public.actv_set_sales_pause(false,'Fixture: ventas abiertas');
do $$ begin
  assert public.actv_public_community_calendar(false) @> '[{"name":"Ficha visible","checkout_slug":"rls-calendar-open"}]'::jsonb;
  assert public.actv_public_community_calendar(false) @> '[{"name":"Ficha comunitaria sin contrato","checkout_slug":null}]'::jsonb;
  assert not (public.actv_public_community_calendar(false) @> '[{"name":"Ficha privada"}]'::jsonb);
  assert public.actv_public_race_info('rls-calendar-open',false)->>'sales_paused'='false';
  update public.actv_community_events set event_date=current_date+10 where name='Ficha visible';
  assert public.actv_public_community_calendar(false) @> '[{"name":"Ficha visible","checkout_slug":null}]'::jsonb;
  update public.actv_community_events set event_date=current_date+8 where name='Ficha visible';
  update public.actv_community_events set status='tentative' where name='Ficha visible';
  assert public.actv_public_community_calendar(false) @> '[{"name":"Ficha visible","checkout_slug":null}]'::jsonb;
  update public.actv_community_events set status='scheduled' where name='Ficha visible';
  assert public.actv_public_community_calendar(true) @> '[{"name":"Ficha visible","checkout_slug":null}]'::jsonb;
end $$;
select public.actv_set_sales_pause(true,'Fixture: pausa general de nuevas ventas');
do $$ begin
  assert public.actv_public_community_calendar(false) @> '[{"name":"Ficha visible","checkout_slug":null}]'::jsonb;
  assert public.actv_public_race_schedule(false) @> '[{"event_id":"bb000000-0000-4000-8000-000000000001","sales_paused":true}]'::jsonb;
  assert public.actv_public_race_info('rls-calendar-open',false)->>'sales_paused'='true';
end $$;
reset role;
do $$ begin
  assert public.actv_guest_race_info('bb000000-0000-4000-8000-000000000001')->>'sales_paused'='false', 'global pause does not change existing order race metadata';
end $$;
set local role authenticated;
select public.actv_set_sales_pause(false,'Fixture: reapertura de nuevas ventas');
do $$ begin
  assert public.actv_public_community_calendar(false) @> '[{"name":"Ficha visible","checkout_slug":"rls-calendar-open"}]'::jsonb;
end $$;

select set_config('request.jwt.claim.sub','aa000000-0000-4000-8000-000000000002',true);
do $$ begin
  assert (select count(*)=1 from public.perfiles), 'cashier can read only their profile';
  assert (select count(*)=1 from public.eventos), 'cashier sees only assigned race';
  assert (select count(*)=1 from public.inscripciones where folio_asignado like 'RLS-%');
  assert not has_column_privilege(current_user,'public.inscripciones','foto_evidencia','SELECT');
  assert not exists (select from storage.objects where name='rls-private.jpg');
  assert public.actv_can_work_event('bb000000-0000-4000-8000-000000000001');
  assert not public.actv_can_work_event('bb000000-0000-4000-8000-000000000002');
  assert not exists (select from public.actv_community_events);
  assert not has_table_privilege(current_user,'public.atletas','TRUNCATE');
  assert not has_table_privilege(current_user,'public.inscripciones','INSERT');
  assert not has_column_privilege(current_user,'public.inscripciones','kit_entregado','UPDATE');
  assert not has_schema_privilege(current_user,'actv_payments','USAGE');
  begin
    perform public.actv_set_staff_access(auth.uid(),'Caja','','Administrador');
    raise exception 'cashier granted administrator';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.actv_community_events(name,event_date,published,linked_event_id)
      values ('Publicación denegada',current_date,true,'bb000000-0000-4000-8000-000000000001');
    raise exception 'cashier published a linked listing';
  exception when insufficient_privilege then null; end;
  begin
    insert into storage.objects(bucket_id,name)
      values ('calendar-flyers','dd000000-0000-4000-8000-000000000003.png');
    raise exception 'cashier uploaded a flyer';
  exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claim.sub','aa000000-0000-4000-8000-000000000005',true);
do $$ begin
  assert public.actv_can_work_event('bb000000-0000-4000-8000-000000000002');
  assert not public.actv_can_work_event('bb000000-0000-4000-8000-000000000001');
  assert not public.actv_is_payment_manager();
  assert not exists (select from storage.objects where name='rls-private.jpg');
end $$;

select set_config('request.jwt.claim.sub','aa000000-0000-4000-8000-000000000004',true);
do $$ begin
  assert public.actv_operations_event('bb000000-0000-4000-8000-000000000001')->>'can_manage'='true';
  assert not public.actv_can_work_event('bb000000-0000-4000-8000-000000000001');
  begin
    perform public.actv_operations_event('bb000000-0000-4000-8000-000000000002');
    raise exception 'organizer read another event';
  exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claim.sub','aa000000-0000-4000-8000-000000000003',true);
do $$ begin
  assert (select rol='Sin acceso' from public.perfiles);
  assert not public.actv_is_payment_staff();
  assert not exists (select from public.clientes where id='ee000000-0000-4000-8000-000000000001');
  assert not exists (select from public.inscripciones);
  assert public.actv_runner_dashboard()->'registrations'='[]'::jsonb;
end $$;

select set_config('request.jwt.claim.sub','',true);
select set_config('request.jwt.claim.role','anon',true);
set local role anon;
do $$ begin
  assert not has_table_privilege(current_user,'public.cotizaciones','SELECT');
  assert not has_function_privilege(current_user,'public.actv_runner_dashboard()','EXECUTE');
  assert public.actv_public_community_calendar(false) @> '[{"name":"Ficha visible"}]'::jsonb;
  assert not (public.actv_public_community_calendar(false) @> '[{"name":"Ficha privada"}]'::jsonb);
  assert (select count(*)=1 from storage.objects where name like 'dd000000-%');
  assert not exists (select from storage.objects where name='rls-private.jpg');
end $$;

-- Public requests are idempotent and bounded. Only a manager may view or
-- convert them to a quotation. A saved quotation consumes the request once.
do $$
declare request_id constant uuid := 'ac000000-0000-4000-8000-000000000001';
begin
  assert not has_function_privilege(current_user,'public.actv_pending_quote_requests(integer,integer)','EXECUTE');
  assert not has_function_privilege(current_user,'public.actv_submit_quote_request(uuid,text,text,text,text,text,date,integer,text)','EXECUTE');
end $$;
reset role;
set local role service_role;
do $$ declare request_id constant uuid := 'ac000000-0000-4000-8000-000000000001'; begin
  assert public.actv_submit_quote_request(request_id,'Cliente de prueba','Club','quote-fixture@example.invalid','8681234567','Evento sintético',current_date+30,50,'Playeras');
  assert public.actv_submit_quote_request(request_id,'Cliente de prueba','Club','QUOTE-FIXTURE@example.invalid','8681234567','Evento sintético',current_date+30,50,'Playeras');
  begin
    perform public.actv_submit_quote_request(request_id,'Cliente de prueba','Club','quote-fixture@example.invalid','8681234567','Evento sintético',current_date+30,51,'Playeras');
    raise exception 'reused request changed accepted payload';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.actv_submit_quote_request(gen_random_uuid(),'Cliente de prueba','Club','quote-fixture@example.invalid','8681234567','Evento sintético',current_date+30,0,'Playeras');
    raise exception 'invalid attendee count accepted';
  exception when invalid_parameter_value then null; end;
  for attempt in 1..4 loop
    assert public.actv_submit_quote_request(gen_random_uuid(),'Cliente de prueba','Club','quote-fixture@example.invalid','8681234567','Evento sintético',current_date+30,50,'Playeras');
  end loop;
  begin
    perform public.actv_submit_quote_request(gen_random_uuid(),'Cliente de prueba','Club','quote-fixture@example.invalid','8681234567','Evento sintético',current_date+30,50,'Playeras');
    raise exception 'rate limit was bypassed';
  exception when sqlstate '54000' then null; end;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','aa000000-0000-4000-8000-000000000003',true);
do $$ begin
  begin
    perform public.actv_pending_quote_requests(0,100);
    raise exception 'runner saw quote inbox';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','aa000000-0000-4000-8000-000000000001',true);
do $$
declare request_id constant uuid := 'ac000000-0000-4000-8000-000000000001';
  pending_before bigint;
begin
  assert public.actv_pending_quote_requests(0,100)->'rows' @> '[{"id":"ac000000-0000-4000-8000-000000000001","email":"quote-fixture@example.invalid"}]'::jsonb;
  pending_before := (public.actv_pending_quote_requests(0,100)->>'total')::bigint;
  insert into public.servicios(id,nombre,precio_unitario,tipo_cobro) values ('ac000000-0000-4000-8000-000000000011','Fixture service',0,'Fijo');
  insert into public.cotizaciones(folio,nombre_evento,quote_request_id,asistentes_esperados,desglose_servicios)
    values ((select coalesce(max(folio),0)+1 from public.cotizaciones),'Evento sintético',request_id,1,'[{"id":"ac000000-0000-4000-8000-000000000011","nombre":"Fixture service","tipo":"Fijo","precio_unitario":0,"total_linea":0}]');
  assert (public.actv_pending_quote_requests(0,100)->>'total')::bigint=pending_before-1;
  assert not (public.actv_pending_quote_requests(0,100)->'rows' @> '[{"id":"ac000000-0000-4000-8000-000000000001"}]'::jsonb);
  begin
    insert into public.cotizaciones(folio,nombre_evento,quote_request_id,asistentes_esperados,desglose_servicios)
      values ((select coalesce(max(folio),0)+1 from public.cotizaciones),'Duplicado',request_id,1,'[{"id":"ac000000-0000-4000-8000-000000000011","nombre":"Fixture service","tipo":"Fijo","precio_unitario":0,"total_linea":0}]');
    raise exception 'same public request consumed twice';
  exception when unique_violation then null; end;
end $$;

rollback;
