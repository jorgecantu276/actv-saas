begin;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data) values
 ('a7110000-0000-4000-8000-000000000001','best-one@example.invalid',now(),'{}','{}'),
 ('a7110000-0000-4000-8000-000000000002','best-two@example.invalid',now(),'{}','{}');

do $$ begin
  assert not has_function_privilege('anon','public.actv_my_runner_bests()','EXECUTE');
  assert not has_function_privilege('anon','public.actv_save_runner_best(text,integer,date,boolean)','EXECUTE');
  assert not has_table_privilege('anon','actv_payments.runner_personal_bests','SELECT,INSERT,UPDATE,DELETE');
  assert not has_table_privilege('authenticated','actv_payments.runner_personal_bests','SELECT,INSERT,UPDATE,DELETE');
end $$;
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','a7110000-0000-4000-8000-000000000001',true);
do $$ declare mark jsonb; begin
  assert public.actv_my_runner_bests() = '[]'::jsonb;
  mark := public.actv_save_runner_best('5K',1500,'2026-01-01');
  assert mark = '[{"distance":"5K","elapsed_seconds":1500,"achieved_on":"2026-01-01"}]'::jsonb;
  mark := public.actv_save_runner_best('5K',1400,'2026-02-01');
  assert jsonb_array_length(mark)=1 and (mark->0->>'elapsed_seconds')::integer=1400;
  begin
    perform public.actv_save_runner_best('10K',-1,'2026-01-01');
    raise exception 'Invalid time accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.actv_save_runner_best('5K',1400,'2099-01-01');
    raise exception 'Future date accepted';
  exception when invalid_parameter_value then null; end;
end $$;
select set_config('request.jwt.claim.sub','a7110000-0000-4000-8000-000000000002',true);
do $$ begin
  assert public.actv_my_runner_bests() = '[]'::jsonb;
  assert public.actv_save_runner_best('5K',null,null,true) = '[]'::jsonb;
  assert jsonb_array_length(public.actv_save_runner_best('10K',3000,'2026-01-01'))=1;
end $$;
select set_config('request.jwt.claim.sub','a7110000-0000-4000-8000-000000000001',true);
do $$ begin
  assert public.actv_my_runner_bests() = '[{"distance":"5K","elapsed_seconds":1400,"achieved_on":"2026-02-01"}]'::jsonb;
  assert public.actv_save_runner_best('5K',null,null,true)='[]'::jsonb;
end $$;
reset role;
-- The retained legacy profile uses a non-cascading Auth foreign key.
-- Remove that fixture first to exercise actual Auth deletion and our cascade.
delete from public.perfiles where id='a7110000-0000-4000-8000-000000000002';
delete from auth.users where id='a7110000-0000-4000-8000-000000000002';
do $$ begin
  assert not exists(select from actv_payments.runner_personal_bests where user_id='a7110000-0000-4000-8000-000000000002');
end $$;
rollback;
