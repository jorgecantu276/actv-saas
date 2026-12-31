-- Apply the local synthetic base and migrations through 20261114011800 first.
begin;
do $$ begin
  if current_database() <> 'actv_organizer_timing_fixture' then
    raise exception 'Use an isolated actv_organizer_timing_fixture database';
  end if;
end $$;

insert into auth.users(id,email,email_confirmed_at) values
  ('10000000-0000-4000-8000-000000000001','organizer@example.invalid',now()),
  ('10000000-0000-4000-8000-000000000002','other-organizer@example.invalid',now()),
  ('10000000-0000-4000-8000-000000000003','participant@example.invalid',now()),
  ('10000000-0000-4000-8000-000000000004','buyer@example.invalid',now()),
  ('10000000-0000-4000-8000-000000000005','unconfirmed@example.invalid',null);
insert into public.perfiles(id,email,rol) select id,email,'Cajero' from auth.users;
insert into actv_payments.organizers(id,name) values
  ('20000000-0000-4000-8000-000000000001','Fixture A'),
  ('20000000-0000-4000-8000-000000000002','Fixture B');
insert into actv_payments.members(organizer_id,user_id) values
  ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001'),
  ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002');
insert into actv_payments.staff(user_id,role,all_events)
  values ('10000000-0000-4000-8000-000000000004','cashier',true);
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,nombre_precio_1,precio_1,cupo_maximo,folio_inicial) values
  ('30000000-0000-4000-8000-000000000001','Fixture 5K',current_date+1,'Fixture A','5K','Individual',350,50,1),
  ('30000000-0000-4000-8000-000000000002','Other Fixture 5K',current_date+1,'Fixture B','5K','Individual',350,50,1);
insert into actv_payments.events(event_id,organizer_id,online_enabled) values
  ('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',true),
  ('30000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002',true);
insert into actv_payments.accounts(organizer_id,live_mode,account_id,ready) values
  ('20000000-0000-4000-8000-000000000001',false,'acct_TimingFixture',true);

do $$
declare order_id uuid;
begin
  order_id := (public.actv_create_order(
    '30000000-0000-4000-8000-000000000001',gen_random_uuid(),'online',
    '[{"package":"1","nombre":"Synthetic","apellido":"Runner","telefono":"5550000000",
      "telefono_emergencia":"5550000001","talla_playera":"M"}]',null,false,'buyer@example.invalid',false
  )->>'order_id')::uuid;
  perform public.actv_attach_provider(order_id,'acct_TimingFixture',false,'cs_timing_fixture',null);
  perform public.actv_confirm_stripe(order_id,'acct_TimingFixture',false,'pi_timing_fixture',35000,'mxn',
    'cs_timing_fixture','ch_timing_fixture');
  perform set_config('actv.fixture_registration',public.actv_read_order(order_id)#>>'{registrations,0,id}',true);
end $$;

set local role authenticated;
do $$
declare
  event_id constant uuid := '30000000-0000-4000-8000-000000000001';
  organizer constant text := '10000000-0000-4000-8000-000000000001';
  stranger constant text := '10000000-0000-4000-8000-000000000002';
  runner constant text := '10000000-0000-4000-8000-000000000003';
  buyer constant text := '10000000-0000-4000-8000-000000000004';
  unconfirmed constant text := '10000000-0000-4000-8000-000000000005';
  results constant jsonb := '[{"folio":"001","bib":"0007","revision":1,"status":"finished","chip_ms":1400000}]';
  revision jsonb := jsonb_set(jsonb_set(results,'{0,revision}','2'),'{0,chip_ms}','1399000');
  result jsonb;
  retired_code text;
  code text;
begin
  perform set_config('request.jwt.claim.sub',stranger,true);
  begin
    perform public.actv_preview_organizer_timing(event_id,results);
    raise exception 'Unassigned organizer could preview results';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.actv_create_timing_claim(event_id,'001');
    raise exception 'Unassigned organizer could issue a code';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub',organizer,true);
  if (public.actv_organizer_attendance(event_id)->>'can_issue_timing_claim')::boolean is distinct from true then
    raise exception 'Organizer roster lacks issuance capability';
  end if;
  result := public.actv_preview_organizer_timing(event_id,results);
  if result->>'pending_identity'<>'1' or result->>'written'<>'0' then raise exception 'Unexpected preview %',result; end if;
  result := public.actv_publish_organizer_timing(event_id,results || results);
  if result->>'blocked'<>'2' or result->>'written'<>'0' then raise exception 'Duplicate altered results %',result; end if;
  result := public.actv_publish_organizer_timing(event_id,
    results || jsonb_set(jsonb_set(results,'{0,folio}','"999"'),'{0,bib}','"0999"'));
  if result->>'blocked'<>'1' or result->>'written'<>'0' or result#>>'{rows,1,status}'<>'folio_not_found' then
    raise exception 'Unexpected mixed batch result %',result;
  end if;
  result := public.actv_publish_organizer_timing(event_id,results);
  if result->>'written'<>'1' or result->>'pending_identity'<>'1' then raise exception 'Unexpected pending marks %',result; end if;
  result := public.actv_publish_organizer_timing(event_id,results);
  if result->>'unchanged'<>'1' or result->>'written'<>'0' then raise exception 'Replay was not idempotent %',result; end if;
  result := public.actv_publish_organizer_timing(event_id,jsonb_set(results,'{0,chip_ms}','1000000'));
  if result#>>'{rows,0,status}'<>'revision_conflict' or result->>'written'<>'0' then
    raise exception 'Same-revision overwrite was not blocked %',result;
  end if;
  retired_code := public.actv_create_timing_claim(event_id,'001')->>'token';
  code := public.actv_create_timing_claim(event_id,'001')->>'token';
  if code=retired_code or code !~ '^[a-f0-9]{64}$' then raise exception 'Code did not rotate'; end if;

  perform set_config('request.jwt.claim.sub',buyer,true);
  if (public.actv_organizer_attendance(event_id)->>'can_issue_timing_claim')::boolean is distinct from false then
    raise exception 'Cashier roster exposed organizer authority';
  end if;
  if not public.actv_claim_runner_folio(event_id,'001') then raise exception 'Buyer fixture did not claim purchase'; end if;
  if public.actv_my_timing_results()<>'[]'::jsonb then raise exception 'Buyer saw a private result'; end if;

  perform set_config('request.jwt.claim.sub',unconfirmed,true);
  begin
    perform public.actv_redeem_timing_claim(code);
    raise exception 'Unconfirmed account could redeem';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub',runner,true);
  if public.actv_my_timing_results()<>'[]'::jsonb then raise exception 'Participant saw result before redeeming'; end if;
  begin
    perform public.actv_redeem_timing_claim(retired_code);
    raise exception 'Replaced code could be redeemed';
  exception when no_data_found then null;
  end;
  result := public.actv_redeem_timing_claim(code);
  if result->>'folio'<>'001' or result->>'event_id'<>event_id::text then raise exception 'Wrong claim result %',result; end if;
  begin
    perform public.actv_redeem_timing_claim(code);
    raise exception 'Code could be redeemed twice';
  exception when no_data_found then null;
  end;
  result := public.actv_my_timing_results();
  if jsonb_array_length(result)<>1 or result#>>'{0,bib}'<>'0007' or result#>>'{0,chip_ms}'<>'1400000' then
    raise exception 'Participant did not see expected result %',result;
  end if;

  perform set_config('request.jwt.claim.sub',organizer,true);
  begin
    perform public.actv_create_timing_claim(event_id,'001');
    raise exception 'Previously linked registration could be remapped';
  exception when unique_violation then null;
  end;
  result := public.actv_publish_organizer_timing(event_id,revision);
  if result->>'written'<>'1' or result->>'ready'<>'1' then raise exception 'Correction was not published %',result; end if;
  result := public.actv_publish_organizer_timing(event_id,results);
  if result#>>'{rows,0,status}'<>'older_revision' or result->>'written'<>'0' then raise exception 'Old revision changed result %',result; end if;

  perform set_config('request.jwt.claim.sub',runner,true);
  if public.actv_my_timing_results()#>>'{0,chip_ms}'<>'1399000' then raise exception 'Runner did not see correction'; end if;
  perform set_config('request.jwt.claim.sub',buyer,true);
  if public.actv_my_timing_results()<>'[]'::jsonb then raise exception 'Buyer saw linked result'; end if;
  if has_function_privilege(current_user,'public.actv_publish_timing_batch(uuid,jsonb)','execute') then
    raise exception 'Authenticated user received service intake access';
  end if;
end $$;
set local role service_role;
do $$
declare
  event_id constant uuid := '30000000-0000-4000-8000-000000000001';
  official jsonb := jsonb_build_array(jsonb_build_object(
    'registration_id',current_setting('actv.fixture_registration'),
    'runner_user_id','10000000-0000-4000-8000-000000000003',
    'provider','fixture','external_event_id','42','external_race_id','5k',
    'result_id','result-1','bib','0007','revision',1,'status','finished','chip_ms',1398000));
begin
  begin
    perform public.actv_publish_timing_batch(event_id,jsonb_set(official,'{0,runner_user_id}',
      '"10000000-0000-4000-8000-000000000004"'));
    raise exception 'A trusted batch silently remapped the claimed result';
  exception when invalid_parameter_value then null;
  end;
  if public.actv_publish_timing_batch(event_id,official) <> 1 then raise exception 'Service batch did not apply'; end if;
end $$;
set local role authenticated;
do $$
declare
  result jsonb;
begin
  perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
  result:=public.actv_my_timing_results();
  if jsonb_array_length(result)<>1 or result#>>'{0,chip_ms}'<>'1398000' then
    raise exception 'Official result should supersede organizer result once';
  end if;
end $$;
reset role;
select 'Organizer timing and verified participant workflow passed' as result;
rollback;
