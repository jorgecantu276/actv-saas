-- A project starts closed. All identities and notice text in this test are synthetic.
begin;
update actv_payments.public_capture_configuration set sandbox_enabled=true where singleton;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data) values
 ('a1730000-0000-4000-8000-000000000001','capture-manager@example.invalid',now(),'{}','{}'),
 ('a1730000-0000-4000-8000-000000000002','capture-runner@example.invalid',now(),'{}','{}');
insert into actv_payments.staff(user_id,role) values ('a1730000-0000-4000-8000-000000000001','manager');
update actv_payments.public_capture_configuration set sandbox_enabled=false where singleton;

do $$
declare role_name text;
begin
  assert public.actv_public_capture_status()='{"sandbox_enabled":false,"allowed":false}'::jsonb;
  foreach role_name in array array['anon','authenticated','service_role'] loop
    assert not has_table_privilege(role_name,'actv_payments.public_capture_configuration','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
    assert not has_function_privilege(role_name,'actv_payments.guard_public_capture()','EXECUTE');
  end loop;
  begin
    insert into auth.users(id,email,raw_user_meta_data,raw_app_meta_data) values
      ('a1730000-0000-4000-8000-000000000003','capture-blocked@example.invalid','{"sandbox_enabled":true}','{"actv_staff_identity":true}');
    raise exception 'Account insertion bypassed privacy guard';
  exception when check_violation then null; end;
  assert not exists(select from auth.users where email='capture-blocked@example.invalid');
end $$;

set local role anon;
do $$ begin
  assert public.actv_public_capture_status()->>'allowed'='false';
  assert not has_function_privilege(current_user,'public.actv_submit_quote_request(uuid,text,text,text,text,text,date,integer,text)','EXECUTE');
end $$;
reset role;
set local role service_role;
do $$ begin
  begin
    perform public.actv_submit_quote_request('a1730000-0000-4000-8000-000000000004','Cliente sintético','',
      'capture-quote@example.invalid','8685550100','Carrera sintética',current_date+30,20,'');
    raise exception 'Anonymous quote bypassed privacy guard';
  exception when check_violation then null; end;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','a1730000-0000-4000-8000-000000000001',true);
do $$ begin
  perform public.actv_save_privacy_policy(0,'draft','Responsable sintético','','','','Fixture');
  assert public.actv_public_capture_status()->>'allowed'='false';
  perform public.actv_save_privacy_policy(1,'publish','Responsable sintético','Domicilio sintético',
    'capture-privacy@example.invalid','Texto sintético de privacidad para la prueba','Fixture');
  assert public.actv_public_capture_status()->>'allowed'='true';
end $$;
reset role;

insert into auth.users(id,email,raw_user_meta_data,raw_app_meta_data) values
 ('a1730000-0000-4000-8000-000000000005','capture-permitted@example.invalid','{}','{}');
set local role service_role;
do $$ begin
  assert public.actv_submit_quote_request('a1730000-0000-4000-8000-000000000004','Cliente sintético','',
    'capture-quote@example.invalid','8685550100','Carrera sintética',current_date+30,20,'');
end $$;
reset role;

set local role authenticated;
do $$ begin
  perform public.actv_save_privacy_policy(2,'withdraw','','','','','Fixture');
  assert public.actv_public_capture_status()->>'allowed'='false';
end $$;
reset role;
set local role service_role;
do $$ begin
  assert public.actv_submit_quote_request('a1730000-0000-4000-8000-000000000004','Cliente sintético','',
    'capture-quote@example.invalid','8685550100','Carrera sintética',current_date+30,20,'');
  begin
    perform public.actv_submit_quote_request('a1730000-0000-4000-8000-000000000006','Cliente sintético','',
      'capture-quote@example.invalid','8685550100','Carrera sintética',current_date+30,20,'');
    raise exception 'New quote after withdrawal';
  exception when check_violation then null; end;
end $$;
reset role;
do $$ begin
  -- An existing account can still update its authentication timestamps.
  update auth.users set email_confirmed_at=now() where id='a1730000-0000-4000-8000-000000000005';
  assert exists(select from auth.users where id='a1730000-0000-4000-8000-000000000005' and email_confirmed_at is not null);
  assert (select count(*) from actv_payments.quote_requests where email='capture-quote@example.invalid')=1;
  delete from actv_payments.public_capture_configuration;
  assert public.actv_public_capture_status()='{"sandbox_enabled":false,"allowed":false}'::jsonb;
  begin
    insert into auth.users(id,email) values ('a1730000-0000-4000-8000-000000000006','capture-no-config@example.invalid');
    raise exception 'Missing project configuration opened Auth capture';
  exception when check_violation then null; end;
end $$;
insert into actv_payments.public_capture_configuration(singleton,sandbox_enabled) values(true,true);
do $$ begin
  assert public.actv_public_capture_status()='{"sandbox_enabled":true,"allowed":true}'::jsonb;
end $$;
rollback;
