begin;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data) values
 ('a1710000-0000-4000-8000-000000000001','legacy-manager@example.invalid',now(),'{}','{}'),
 ('a1710000-0000-4000-8000-000000000002','legacy-cashier@example.invalid',now(),'{}','{}');
insert into actv_payments.staff(user_id,role,all_events) values
 ('a1710000-0000-4000-8000-000000000001','manager',false),
 ('a1710000-0000-4000-8000-000000000002','cashier',true);
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1,nombre_precio_1,cupo_maximo,folio_inicial) values
 ('b1710000-0000-4000-8000-000000000001','Historical 171 fixture %_older',current_date-9,'ACTV','5K',999,'General',10,1),
 ('b1710000-0000-4000-8000-000000000002','Historical 171 fixture newer',current_date+3,'ACTV','5K',999,'General',10,1);
insert into actv_payments.events(event_id,organizer_id,live_mode) values
 ('b1710000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000ac7',false);
update actv_payments.sales_control set paused=false;
insert into public.atletas(id,nombre,apellido,telefono,telefono_emergencia,talla_playera) values
 ('c1710000-0000-4000-8000-000000000001','Fixture','Historical','8685550171','8685550172','M'),
 ('c1710000-0000-4000-8000-000000000002','Fixture','Current','8685550173','8685550174','M');
alter table public.inscripciones disable trigger actv_paid_folio_gate;
insert into public.inscripciones(atleta_id,evento_id,folio_asignado,monto_pagado,metodo_pago,paquete_comprado,usuario_id) values
 ('c1710000-0000-4000-8000-000000000001','b1710000-0000-4000-8000-000000000001','171-A',350.25,'efectivo','General','a1710000-0000-4000-8000-000000000002'),
 ('c1710000-0000-4000-8000-000000000001','b1710000-0000-4000-8000-000000000001','171-B',250,'efectivo','General',null),
 ('c1710000-0000-4000-8000-000000000001','b1710000-0000-4000-8000-000000000002','171-C',100,'efectivo','General',null),
 ('c1710000-0000-4000-8000-000000000001','b1710000-0000-4000-8000-000000000002','171-D',-40,'efectivo','General',null);
alter table public.inscripciones enable trigger actv_paid_folio_gate;
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','a1710000-0000-4000-8000-000000000002',true);
do $$ begin
  begin perform public.actv_legacy_financial_summary('Historical 171 fixture',0,25,null);
    raise exception 'Cashier read historic financial summary';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','a1710000-0000-4000-8000-000000000001',true);
do $$
declare result jsonb; order_data jsonb; shift_data jsonb;
begin
  shift_data:=public.actv_open_shift(0);
  order_data:=public.actv_create_staff_order('b1710000-0000-4000-8000-000000000002',gen_random_uuid(),'cash',
    '[{"athlete_id":"c1710000-0000-4000-8000-000000000002","package":1}]'::jsonb,false);
  perform public.actv_prepare_cash_tender((order_data->>'order_id')::uuid,(shift_data->>'id')::uuid,99900);
  assert public.actv_confirm_cash((order_data->>'order_id')::uuid,(shift_data->>'id')::uuid,99900)->>'state'='issued';
  -- A newly captured order in the same event must not enter legacy totals.
  result:=public.actv_legacy_financial_summary('Historical 171 fixture',0,1,null);
  assert (result->>'total')::int=2;
  assert result->'summary' @> '{"registrations":4,"nominal_minor":70025,"unknown_amount":1,"missing_operator":3}'::jsonb;
  assert result->'rows'->0->>'event_name'='Historical 171 fixture newer';
  assert (result->'rows'->0->>'nominal_minor')::bigint=10000;
  result:=public.actv_legacy_financial_summary('%_',0,25,null);
  assert result->'rows' @> '[{"event_id":"b1710000-0000-4000-8000-000000000001","registrations":2,"nominal_minor":60025}]'::jsonb;
  result:=public.actv_legacy_financial_summary('',0,25,'b1710000-0000-4000-8000-000000000002');
  assert (result->>'total')::int=1 and result->'summary' @> '{"registrations":2,"nominal_minor":10000,"unknown_amount":1}'::jsonb;
  assert not ((result->'rows'->0) ?| array['athlete_id','usuario_id','phone','email']);
  assert public.actv_legacy_financial_summary('Historical 171 fixture',1,1,null)->'rows'->0->>'event_name'='Historical 171 fixture %_older';
  begin perform public.actv_legacy_financial_summary('',0,101,null); raise exception 'Accepted invalid page'; exception when invalid_parameter_value then null; end;
end $$;
reset role;
rollback;
