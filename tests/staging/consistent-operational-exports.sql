begin;

-- Synthetic fixtures span more than one internal page for every export.
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data) values
 ('a1630000-0000-4000-8000-000000000001','export163-manager@example.invalid',now(),'{}','{}'),
 ('a1630000-0000-4000-8000-000000000002','export163-cashier@example.invalid',now(),'{}','{"actv_staff_identity":true}'),
 ('a1630000-0000-4000-8000-000000000003','export163-organizer@example.invalid',now(),'{}','{}'),
 ('a1630000-0000-4000-8000-000000000004','export163-runner@example.invalid',now(),'{}','{}'),
 ('a1630000-0000-4000-8000-000000000005','export163-lead@example.invalid',now(),'{}','{}');
insert into actv_payments.staff(user_id,role) values
 ('a1630000-0000-4000-8000-000000000001','manager'),('a1630000-0000-4000-8000-000000000002','cashier'),('a1630000-0000-4000-8000-000000000005','moderator');
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1) values
 ('b1630000-0000-4000-8000-000000000001','Export fixture race',current_date,'ACTV','5K',180),
 ('b1630000-0000-4000-8000-000000000002','Export fixture unrelated race',current_date,'ACTV','5K',180);
insert into actv_payments.staff_events(user_id,event_id) values
 ('a1630000-0000-4000-8000-000000000002','b1630000-0000-4000-8000-000000000001'),
 ('a1630000-0000-4000-8000-000000000005','b1630000-0000-4000-8000-000000000001');
insert into actv_payments.organizers(id,name) values ('c1630000-0000-4000-8000-000000000001','Export fixture organizer');
insert into actv_payments.members(organizer_id,user_id) values
 ('c1630000-0000-4000-8000-000000000001','a1630000-0000-4000-8000-000000000003');
insert into actv_payments.events(event_id,organizer_id) values
 ('b1630000-0000-4000-8000-000000000001','c1630000-0000-4000-8000-000000000001');

insert into public.clubes(nombre) select 'Snapshot163 Team '||lpad(i::text,3,'0') from generate_series(1,105) i;
insert into public.clubes(nombre) values ('Snapshot163 Alpha'),('Snapshot163 Alpha extra');
insert into public.atletas(id,nombre,apellido,telefono,telefono_emergencia,talla_playera,club,created_at)
select ('d1630000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,
 'Persona '||lpad(i::text,3,'0'),'Fixture163','8686543210','8686543219','M',
 case when i<=210 then 'Snapshot163 Alpha' else 'Snapshot163 Alpha extra' end,
 '2026-01-01T00:00:00Z'::timestamptz + i*interval '1 minute' from generate_series(1,211) i;
alter table public.inscripciones disable trigger actv_paid_folio_gate;
insert into public.inscripciones(id,atleta_id,evento_id,folio_asignado,monto_pagado,metodo_pago,paquete_comprado,usuario_id,kit_entregado)
select ('e1630000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,
 ('d1630000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'b1630000-0000-4000-8000-000000000001',
 'EXP-'||lpad(i::text,3,'0'),180,'efectivo','General','a1630000-0000-4000-8000-000000000002',i%2=0
 from generate_series(1,210) i;
alter table public.inscripciones enable trigger actv_paid_folio_gate;

-- All page readers and the wrapper must continue to share one MVCC snapshot.
do $$ begin
  assert (select count(*)=4 and bool_and(provolatile='s') from pg_proc where oid in (
    'public.actv_operations_export(text,text,text,text,uuid,text)'::regprocedure,
    'public.actv_operations_athletes_page(text,text,text,integer,integer)'::regprocedure,
    'public.actv_operations_clubs(text,integer,integer,text)'::regprocedure,
    'public.actv_operations_roster(uuid,text,integer,integer,text,text)'::regprocedure));
end $$;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','a1630000-0000-4000-8000-000000000002',true);
do $$
declare result jsonb; expected jsonb; direction text; kit_filter text; race uuid:='b1630000-0000-4000-8000-000000000001';
begin
  foreach direction in array array['nombre_asc','nombre_desc','recientes'] loop
    result:=public.actv_operations_export('athletes','(868) 654-3210',direction,'Snapshot163 Alpha');
    expected:= (public.actv_operations_athletes_page('(868) 654-3210','Snapshot163 Alpha',direction,0,100)->'rows')
      ||(public.actv_operations_athletes_page('(868) 654-3210','Snapshot163 Alpha',direction,100,100)->'rows')
      ||(public.actv_operations_athletes_page('(868) 654-3210','Snapshot163 Alpha',direction,200,100)->'rows');
    assert (result->>'total')::int=210 and result->'rows'=expected, 'athletes exact query, club and order';
  end loop;
  assert public.actv_operations_export('athletes','Not a fixture runner')='{"total":0,"rows":[]}'::jsonb;
  foreach direction in array array['az','za','mayor','menor'] loop
    result:=public.actv_operations_export('clubs','Snapshot163 Team',direction);
    expected:=(public.actv_operations_clubs('Snapshot163 Team',0,100,direction)->'rows')
      ||(public.actv_operations_clubs('Snapshot163 Team',100,100,direction)->'rows');
    assert (result->>'total')::int=105 and result->'rows'=expected, 'club exact query and order';
  end loop;
  result:=public.actv_operations_export('clubs','Snapshot163 Alpha','mayor');
  assert (result->>'total')::int=2 and result#>>'{rows,0,nombre}'='Snapshot163 Alpha';
  assert (result#>>'{rows,0,total_atletas}')::int=210, 'actual club member count';
  begin perform public.actv_operations_export('roster',p_event_id=>race); raise exception 'cashier detailed export'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub','a1630000-0000-4000-8000-000000000005',true);
  foreach direction in array array['folio_asc','folio_desc','fecha_asc','fecha_desc','nombre_asc','nombre_desc'] loop
    result:=public.actv_operations_export('roster','EXP-',direction,p_event_id=>race);
    expected:=(public.actv_operations_roster(race,'EXP-',0,100,'all',direction)->'rows')
      ||(public.actv_operations_roster(race,'EXP-',100,100,'all',direction)->'rows')
      ||(public.actv_operations_roster(race,'EXP-',200,100,'all',direction)->'rows');
    assert (result->>'total')::int=210 and result->'rows'=expected, 'report exact query and order';
  end loop;
  foreach kit_filter in array array['pending','delivered'] loop
    result:=public.actv_operations_export('roster','EXP-',p_event_id=>race,p_filter=>kit_filter);
    expected:=(public.actv_operations_roster(race,'EXP-',0,100,kit_filter)->'rows')
      ||(public.actv_operations_roster(race,'EXP-',100,100,kit_filter)->'rows');
    assert (result->>'total')::int=105 and result->'rows'=expected, 'kit exact query and filter';
  end loop;
  assert (public.actv_operations_export('roster','(868) 654-3210',p_event_id=>race)->>'total')::int=210;
  begin perform public.actv_operations_export('roster',p_event_id=>'b1630000-0000-4000-8000-000000000002'); raise exception 'unassigned race export'; exception when insufficient_privilege then null; end;
  begin perform public.actv_operations_export('invalid'); raise exception 'unknown export'; exception when invalid_parameter_value then null; end;
  begin perform public.actv_operations_export('athletes',p_sort=>'invalid'); raise exception 'invalid sort export'; exception when invalid_parameter_value then null; end;
  begin perform public.actv_operations_export('roster',p_event_id=>race,p_filter=>'invalid'); raise exception 'invalid filter export'; exception when invalid_parameter_value then null; end;
end $$;

select set_config('request.jwt.claim.sub','a1630000-0000-4000-8000-000000000001',true);
do $$ begin
  assert public.actv_operations_export('roster',p_event_id=>'b1630000-0000-4000-8000-000000000002')='{"total":0,"rows":[]}'::jsonb;
end $$;
select set_config('request.jwt.claim.sub','a1630000-0000-4000-8000-000000000003',true);
do $$ begin
  assert (public.actv_operations_roster('b1630000-0000-4000-8000-000000000001')->>'total')::int=210;
  begin perform public.actv_operations_export('roster',p_event_id=>'b1630000-0000-4000-8000-000000000001'); raise exception 'organizer detailed export'; exception when insufficient_privilege then null; end;
  begin perform public.actv_operations_export('athletes'); raise exception 'organizer athlete export'; exception when insufficient_privilege then null; end;
  begin perform public.actv_operations_export('clubs'); raise exception 'organizer club export'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','a1630000-0000-4000-8000-000000000004',true);
do $$ begin
  begin perform public.actv_operations_export('athletes'); raise exception 'runner export'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','a1630000-0000-4000-8000-000000000001',true);
select public.actv_set_staff_access('a1630000-0000-4000-8000-000000000002','Export fixture cashier','','Cajero','{}'::uuid[],false);
select set_config('request.jwt.claim.sub','a1630000-0000-4000-8000-000000000002',true);
do $$ begin
  begin perform public.actv_operations_export('clubs'); raise exception 'revoked staff export'; exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claim.sub','',true);
set local role anon;
do $$ begin
  assert not has_function_privilege(current_user,'public.actv_operations_export(text,text,text,text,uuid,text)','EXECUTE');
  begin perform public.actv_operations_export('clubs'); raise exception 'anonymous export'; exception when insufficient_privilege then null; end;
end $$;

rollback;
