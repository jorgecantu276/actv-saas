begin;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data) values
 ('a9000000-0000-4000-8000-000000000001','club-delete-manager@example.invalid',now(),'{}','{}'),
 ('a9000000-0000-4000-8000-000000000002','club-delete-cashier@example.invalid',now(),'{}','{}');
insert into actv_payments.staff(user_id,role) values ('a9000000-0000-4000-8000-000000000001','manager'),('a9000000-0000-4000-8000-000000000002','cashier');
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1) values ('a9000000-0000-4000-8000-000000000003','Synthetic club permissions',current_date,'ACTV','5K',100);
insert into actv_payments.staff_events(user_id,event_id) values ('a9000000-0000-4000-8000-000000000002','a9000000-0000-4000-8000-000000000003');
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','a9000000-0000-4000-8000-000000000002',true);
select set_config('actv.test_club_id',public.actv_save_club(null,jsonb_build_object('nombre','Synthetic deletion rule club','responsable1','Fixture','telefono1','8685550100'))->>'id',true);
do $$ begin
  begin perform public.actv_delete_club(current_setting('actv.test_club_id')::bigint); raise exception 'cashier deleted club'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','a9000000-0000-4000-8000-000000000001',true);
do $$ begin
  assert public.actv_delete_club(current_setting('actv.test_club_id')::bigint);
end $$;
reset role;
do $$ begin
  assert not exists(select from public.clubes where id=current_setting('actv.test_club_id')::bigint);
  assert exists(select from actv_payments.club_changes where club_id=current_setting('actv.test_club_id')::bigint and action='DELETE' and actor='a9000000-0000-4000-8000-000000000001');
end $$;
rollback;
