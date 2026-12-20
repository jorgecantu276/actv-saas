begin;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data) values
 ('a1830200-0000-4000-8000-000000000001','manager18302@example.invalid',now(),'{}','{}'),
 ('a1830200-0000-4000-8000-000000000002','outsider18302@example.invalid',now(),'{}','{}');
insert into actv_payments.staff(user_id,role,all_events) values ('a1830200-0000-4000-8000-000000000001','manager',true);
insert into actv_payments.organizers(id,name) values ('b1830200-0000-4000-8000-000000000001','Synthetic pilot organizer');
insert into actv_payments.accounts(organizer_id,live_mode,account_id,ready) values ('b1830200-0000-4000-8000-000000000001',false,'acct_pilot18302',true);
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1,nombre_precio_1,cupo_maximo,folio_inicial)
select ('c1830200-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'Pilot fixture '||n,current_date+n+1,'ACTV','5K',100,'General',10,1 from generate_series(1,3)n;
insert into actv_payments.events(event_id,organizer_id,slug,online_enabled)
select ('c1830200-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'b1830200-0000-4000-8000-000000000001','pilot-18302-'||n,true from generate_series(1,3)n;
update actv_payments.sales_control set paused=false;
set local role service_role;
do $$ declare
  selected constant uuid:='c1830200-0000-4000-8000-000000000001';
  excluded constant uuid:='c1830200-0000-4000-8000-000000000002';
  items constant jsonb:='[{"nombre":"Fixture","apellido":"Runner","telefono":"8685550100","telefono_emergencia":"8685550101","talla_playera":"M","package":1}]';
  prior jsonb; not_started jsonb;
begin
  assert public.actv_catalog(excluded,null) is not null;
  prior:=public.actv_reserve_stripe_elements(excluded,gen_random_uuid(),items,'pilot-prior@example.invalid',false);
  perform public.actv_authorize_provider_attempt((prior->>'order_id')::uuid,'online_intent','canonical');
  perform set_config('actv_test.pilot_prior',prior->>'order_id',true);
  not_started:=public.actv_reserve_stripe_elements(excluded,gen_random_uuid(),items,'pilot-not-started@example.invalid',false);
  perform set_config('actv_test.pilot_unstarted',not_started->>'order_id',true);
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','a1830200-0000-4000-8000-000000000002',true);
do $$ begin
  begin perform public.actv_pilot_online_status(); raise exception 'Outsider read pilot'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','a1830200-0000-4000-8000-000000000001',true);
do $$ begin
  begin perform public.actv_set_pilot_online_gate(0,true,array['c1830200-0000-4000-8000-000000000001']::uuid[],'Synthetic enrollment'); raise exception 'Pilot changed without pause'; exception when check_violation then null; end;
end $$;
reset role;
update actv_payments.sales_control set paused=true;
set local role authenticated;
do $$ begin
  assert (public.actv_set_pilot_online_gate(0,true,array['c1830200-0000-4000-8000-000000000001']::uuid[],'Synthetic enrollment')->>'enabled')::boolean;
  begin perform public.actv_set_pilot_online_gate(0,false,'{}'::uuid[],'Stale revision'); raise exception 'Stale cohort change'; exception when sqlstate 'PT409' then null; end;
end $$;
reset role;
update actv_payments.sales_control set paused=false;
set local role service_role;
do $$ declare
  selected constant uuid:='c1830200-0000-4000-8000-000000000001';
  excluded constant uuid:='c1830200-0000-4000-8000-000000000002';
  prior uuid:=current_setting('actv_test.pilot_prior')::uuid;
  unstarted uuid:=current_setting('actv_test.pilot_unstarted')::uuid;
  items constant jsonb:='[{"nombre":"Fixture","apellido":"Runner","telefono":"8685550100","telefono_emergencia":"8685550101","talla_playera":"M","package":1}]';
begin
  assert public.actv_catalog(selected,null) is not null;
  assert public.actv_catalog(excluded,null) is null;
  assert (public.actv_reserve_stripe_elements(selected,gen_random_uuid(),items,'pilot-new@example.invalid',false)->>'state')='pending';
  begin perform public.actv_reserve_stripe_elements(excluded,gen_random_uuid(),items,'pilot-blocked@example.invalid',false);
    raise exception 'Excluded online checkout accepted'; exception when check_violation then null; end;
  begin perform public.actv_authorize_provider_attempt(unstarted,'online_intent','canonical'); raise exception 'Unstarted excluded payment accepted'; exception when check_violation then null; end;
  assert public.actv_authorize_provider_attempt(prior,'online_intent','canonical');
  perform public.actv_attach_stripe_elements(prior,'acct_pilot18302',false,'pi_pilot18302');
  assert public.actv_confirm_stripe(prior,'acct_pilot18302',false,'pi_pilot18302',10000,'mxn',null,'ch_pilot18302')->>'state'='issued';
end $$;
reset role;
rollback;
