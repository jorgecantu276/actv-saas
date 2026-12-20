-- Verify complete manager inbox, literal search, reversible archive and conversion.
begin;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data) values
 ('a8000000-0000-4000-8000-000000000001','quote-manager@example.invalid',now(),'{}','{}'),
 ('a8000000-0000-4000-8000-000000000002','quote-runner@example.invalid',now(),'{}','{}');
insert into actv_payments.staff(user_id,role) values ('a8000000-0000-4000-8000-000000000001','manager');
insert into actv_payments.quote_requests(id,name,email,phone,event_name,attendees,created_at)
select md5('pilot-inbox-'||n)::uuid,'Pilot contact '||n,'pilot-'||n||'@example.invalid','8685550100','Pilot inbox fixture '||n,50,now()+n*interval '1 second' from generate_series(1,56) n;
insert into actv_payments.quote_requests(id,name,email,phone,event_name,attendees)
values ('a8000000-0000-4000-8000-000000000003','Literal marker','mark@example.invalid','8685550101','Pilot inbox fixture 100%_literal',10);
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','a8000000-0000-4000-8000-000000000002',true);
do $$ begin
  begin perform public.actv_quote_inbox(0,15,'',false); raise exception 'runner read inbox'; exception when insufficient_privilege then null; end;
  begin perform public.actv_quote_history(0,15,'','reciente'); raise exception 'runner read quote history'; exception when insufficient_privilege then null; end;
  begin perform public.actv_set_quote_request_archived(md5('pilot-inbox-1')::uuid,true,'Fixture'); raise exception 'runner archived request'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','a8000000-0000-4000-8000-000000000001',true);
do $$
declare request_id uuid := md5('pilot-inbox-1')::uuid; result jsonb;
begin
  result:=public.actv_quote_inbox(45,15,'pilot inbox fixture',false);
  assert (result->>'total')::integer=57 and jsonb_array_length(result->'rows')=12;
  assert (public.actv_quote_inbox(0,15,'100%_literal',false)->>'total')::integer=1;
  assert public.actv_set_quote_request_archived(request_id,true,'Fixture archive');
  assert public.actv_set_quote_request_archived(request_id,true,'Fixture archive');
  assert (public.actv_quote_inbox(0,15,'pilot inbox fixture',false)->>'total')::integer=56;
  assert public.actv_quote_inbox(0,15,'pilot inbox fixture',true)->'rows' @> jsonb_build_array(jsonb_build_object('id',request_id,'archive_reason','Fixture archive'));
  begin
    insert into public.cotizaciones(nombre_evento,quote_request_id) values('Archived should fail',request_id);
    raise exception 'Archived request converted';
  exception when check_violation then null; end;
  assert public.actv_set_quote_request_archived(request_id,false,null);
  assert (public.actv_quote_inbox(0,15,'pilot inbox fixture',false)->>'total')::integer=57;
  insert into public.servicios(id,nombre,precio_unitario,tipo_cobro) values ('a8000000-0000-4000-8000-000000000011','Fixture service',0,'Fijo');
  insert into public.cotizaciones(nombre_evento,quote_request_id,asistentes_esperados,desglose_servicios) values('Synthetic converted quote fixture',request_id,1,'[{"id":"a8000000-0000-4000-8000-000000000011","nombre":"Fixture service","tipo":"Fijo","precio_unitario":0,"total_linea":0}]');
  assert (public.actv_quote_history(0,25,'synthetic converted quote fixture','reciente')->>'total')::integer=1;
  assert (public.actv_quote_history(0,25,'synthetic converted quote fixture','az')->'rows'->0->>'quote_request_id')::uuid=request_id;
  assert (public.actv_quote_inbox(0,15,'pilot inbox fixture',false)->>'total')::integer=56;
  begin perform public.actv_set_quote_request_archived(request_id,true,'Fixture'); raise exception 'converted request archived'; exception when check_violation then null; end;
end $$;
reset role;
-- Saturate the shared one-hour budget with distinct synthetic addresses.
insert into actv_payments.quote_requests(id,name,email,phone,event_name,attendees)
select gen_random_uuid(),'Synthetic flood','budget-'||n||'@example.invalid','8685550100','Synthetic capacity fixture',10
from generate_series(1,greatest(0,119-(select count(*)::integer from actv_payments.quote_requests where created_at>now()-interval '1 hour'))) n;
do $$ begin
  assert not has_function_privilege('anon','public.actv_submit_quote_request(uuid,text,text,text,text,text,date,integer,text)','EXECUTE');
  assert not has_function_privilege('authenticated','public.actv_submit_quote_request(uuid,text,text,text,text,text,date,integer,text)','EXECUTE');
  assert not has_function_privilege('anon','public.actv_consume_public_admission(text)','EXECUTE');
  assert not has_function_privilege('authenticated','public.actv_consume_public_admission(text)','EXECUTE');
end $$;
set local role service_role;
do $$ begin
  assert public.actv_consume_public_admission(repeat('a',64));
  assert not public.actv_consume_public_admission(repeat('a',64));
  assert public.actv_consume_public_admission(repeat('b',64));
end $$;
select set_config('request.jwt.claim.sub','',true);
select set_config('request.jwt.claim.role','service_role',true);
do $$ declare req constant uuid:='a8000000-0000-4000-8000-000000000099'; begin
 assert public.actv_submit_quote_request(req,'Synthetic buyer','','budget-original@example.invalid','8685550100','Synthetic quote',null,10,'');
 assert public.actv_submit_quote_request(req,'Synthetic buyer','','budget-original@example.invalid','8685550100','Synthetic quote',null,10,'');
 begin
   perform public.actv_submit_quote_request(gen_random_uuid(),'Synthetic buyer','','budget-rotated@example.invalid','8685550100','Synthetic quote',null,10,'');
   raise exception 'Rotating address bypassed shared intake budget';
 exception when sqlstate '54000' then null; end;
end $$;
reset role;
rollback;
