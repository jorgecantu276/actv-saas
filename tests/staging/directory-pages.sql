begin;

-- Disposable fixtures exercise the Auth profile trigger and trusted staff
-- lifecycle rather than caller-controlled profile role metadata.
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data) values
  ('d156a000-0000-4000-8000-000000000001','directory-manager@example.invalid',now(),'{}','{}'),
  ('d156a000-0000-4000-8000-000000000002','directory-cashier@example.invalid',now(),'{}','{"actv_staff_identity":true}'),
  ('d156a000-0000-4000-8000-000000000003','directory-runner@example.invalid',now(),'{"rol":"Administrador"}','{}'),
  ('d156a000-0000-4000-8000-000000000004','directory-organizer@example.invalid',now(),'{}','{}');
insert into actv_payments.staff(user_id,role) values ('d156a000-0000-4000-8000-000000000001','manager');
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1)
values ('d156b000-0000-4000-8000-000000000001','Directory fixture',current_date+8,'ACTV','5 km',120);
insert into actv_payments.organizers(id,name) values ('d156c000-0000-4000-8000-000000000001','Directory organizer fixture');
insert into actv_payments.members(organizer_id,user_id)
values ('d156c000-0000-4000-8000-000000000001','d156a000-0000-4000-8000-000000000004');
insert into actv_payments.events(event_id,organizer_id,online_enabled,slug)
values ('d156b000-0000-4000-8000-000000000001','d156c000-0000-4000-8000-000000000001',false,'directory-156-fixture');

insert into public.atletas(id,nombre,apellido,telefono,telefono_emergencia,talla_playera,club,created_at) values
  ('d156d000-0000-4000-8000-000000000001','Ana','Fixture 156','8686543210','8686543219','M','Directory156 Alpha','2026-01-01T00:00:00Z'),
  ('d156d000-0000-4000-8000-000000000002','Bruno','Fixture 156','+52 (868) 654-3210','8686543219','M','Directory156 Alpha','2026-01-02T00:00:00Z'),
  ('d156d000-0000-4000-8000-000000000003','Carlos','Fixture 156','+1 868-654-3210','8686543219','M','Directory156 Alpha extra','2026-01-03T00:00:00Z'),
  ('d156d000-0000-4000-8000-000000000004','Dani','Fixture 156','8686543211','8686543219','M','Directory156 Alpha','2026-01-04T00:00:00Z'),
  ('d156d000-0000-4000-8000-000000000005','Dani','Fixture 156','8686543212','8686543219','M','Directory156 Alpha','2026-01-04T00:00:00Z');

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','d156a000-0000-4000-8000-000000000001',true);
select public.actv_set_staff_access('d156a000-0000-4000-8000-000000000002','Caja fixture','','Cajero',
  array['d156b000-0000-4000-8000-000000000001']::uuid[]);
select set_config('request.jwt.claim.sub','d156a000-0000-4000-8000-000000000002',true);

do $$
declare page jsonb; direction text;
begin
  -- Old Caja lookup still sees all people sharing the local phone.
  assert (public.actv_operations_athletes('(868) 654-3210')->>'total')::int=3;
  assert (public.actv_operations_athletes('Fixture 156%')->>'total')::int=0;
  assert (public.actv_operations_athletes_page('Fixture 15_')->>'total')::int=0;
  assert (public.actv_operations_athletes('Directory156 Alpha extra')->>'total')::int=1;
  page:=public.actv_operations_athletes_page('(868) 654-3210','Directory156 Alpha','nombre_asc',0,1);
  assert (page->>'total')::int=2 and jsonb_array_length(page->'rows')=1;
  assert page->'rows'->0->>'id'='d156d000-0000-4000-8000-000000000001';
  page:=public.actv_operations_athletes_page('(868) 654-3210','Directory156 Alpha','nombre_asc',1,1);
  assert (page->>'total')::int=2 and page->'rows'->0->>'id'='d156d000-0000-4000-8000-000000000002';
  page:=public.actv_operations_athletes_page('+52 868 6543210','Directory156 Alpha');
  assert (page->>'total')::int=1 and page->'rows'->0->>'id'='d156d000-0000-4000-8000-000000000002';
  page:=public.actv_operations_athletes_page('+1 (868) 654-3210','Directory156 Alpha extra');
  assert (page->>'total')::int=1 and page->'rows'->0->>'id'='d156d000-0000-4000-8000-000000000003';
  assert (public.actv_operations_athletes_page('+1 8686543210','Directory156 Alpha')->>'total')::int=0;
  assert (public.actv_operations_athletes_page('8686543219','Directory156 Alpha')->>'total')::int=0;
  assert (public.actv_operations_athletes_page('','Directory156 Alpha')->>'total')::int=4;
  assert (public.actv_operations_athletes_page('','Directory156 Alpha extra')->>'total')::int=1;
  page:=public.actv_operations_athletes_page('','Directory156 Alpha','nombre_asc',4,1);
  assert (page->>'total')::int=4 and page->'rows'='[]'::jsonb;

  -- First sort key applies across the whole result; equal names and dates use UUID order.
  assert public.actv_operations_athletes_page('','Directory156 Alpha','nombre_asc',0,1)->'rows'->0->>'id'='d156d000-0000-4000-8000-000000000001';
  assert public.actv_operations_athletes_page('','Directory156 Alpha','nombre_desc',0,1)->'rows'->0->>'id'='d156d000-0000-4000-8000-000000000004';
  assert public.actv_operations_athletes_page('','Directory156 Alpha','recientes',0,1)->'rows'->0->>'id'='d156d000-0000-4000-8000-000000000004';
  foreach direction in array array['nombre_asc','nombre_desc','recientes'] loop
    page:=public.actv_operations_athletes_page('Dani Fixture 156','Directory156 Alpha',direction,0,1);
    assert (page->>'total')::int=2 and page->'rows'->0->>'id'='d156d000-0000-4000-8000-000000000004';
    page:=public.actv_operations_athletes_page('Dani Fixture 156','Directory156 Alpha',direction,1,1);
    assert (page->>'total')::int=2 and page->'rows'->0->>'id'='d156d000-0000-4000-8000-000000000005';
  end loop;
  begin perform public.actv_operations_athletes_page(p_sort=>'arbitrary'); raise exception 'invalid sort accepted';
    exception when invalid_parameter_value then null; end;
  begin perform public.actv_operations_athletes_page(p_offset=>-1); raise exception 'invalid offset accepted';
    exception when invalid_parameter_value then null; end;
  begin perform public.actv_operations_athletes_page(p_limit=>101); raise exception 'invalid limit accepted';
    exception when invalid_parameter_value then null; end;
  begin perform public.actv_operations_athletes_page(p_query=>null); raise exception 'null query accepted';
    exception when invalid_parameter_value then null; end;
  begin perform public.actv_operations_athletes_page(p_club=>repeat('a',257)); raise exception 'invalid club accepted';
    exception when invalid_parameter_value then null; end;
end $$;

select set_config('request.jwt.claim.sub','d156a000-0000-4000-8000-000000000003',true);
do $$ begin
  assert not public.actv_is_payment_staff();
  begin perform public.actv_operations_athletes_page('','Directory156 Alpha'); raise exception 'runner read directory';
    exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','d156a000-0000-4000-8000-000000000004',true);
do $$ begin
  assert public.actv_operations_event('d156b000-0000-4000-8000-000000000001')->>'can_manage'='true';
  begin perform public.actv_operations_athletes_page('','Directory156 Alpha'); raise exception 'organizer read directory';
    exception when insufficient_privilege then null; end;
end $$;

-- Manager revokes a formerly valid staff identity; the same JWT sub loses access.
select set_config('request.jwt.claim.sub','d156a000-0000-4000-8000-000000000001',true);
select public.actv_set_staff_access('d156a000-0000-4000-8000-000000000002','Caja fixture','','Cajero','{}'::uuid[],false);
select set_config('request.jwt.claim.sub','d156a000-0000-4000-8000-000000000002',true);
do $$ begin
  assert not public.actv_is_payment_staff();
  begin perform public.actv_operations_athletes_page('','Directory156 Alpha'); raise exception 'revoked staff read directory';
    exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claim.sub','',true);
select set_config('request.jwt.claim.role','anon',true);
set local role anon;
do $$ begin
  assert not has_function_privilege(current_user,'public.actv_operations_athletes_page(text,text,text,integer,integer)','EXECUTE');
  begin perform public.actv_operations_athletes_page('','Directory156 Alpha'); raise exception 'anonymous read directory';
    exception when insufficient_privilege then null; end;
end $$;

rollback;
