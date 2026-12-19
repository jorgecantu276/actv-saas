begin;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data) values
 ('a1720000-0000-4000-8000-000000000001','follow-manager@example.invalid',now(),'{}','{}'),
 ('a1720000-0000-4000-8000-000000000002','follow-cashier@example.invalid',now(),'{}','{}');
insert into actv_payments.staff(user_id,role,all_events) values
 ('a1720000-0000-4000-8000-000000000001','manager',false),
 ('a1720000-0000-4000-8000-000000000002','cashier',true);
-- Simulate a retained row whose historical amounts can no longer be recomputed.
alter table public.cotizaciones disable trigger actv_quote_money_integrity;
insert into public.cotizaciones(id,nombre_evento,total) values
 ('b1720000-0000-4000-8000-000000000001','Follow-up fixture 172',1200);
alter table public.cotizaciones enable trigger actv_quote_money_integrity;
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','a1720000-0000-4000-8000-000000000002',true);
do $$ begin
  begin perform public.actv_quote_followup('b1720000-0000-4000-8000-000000000001'); raise exception 'Cashier read followup'; exception when insufficient_privilege then null; end;
  begin perform public.actv_set_quote_followup('b1720000-0000-4000-8000-000000000001',0,'Aceptada','Fixture','c1720000-0000-4000-8000-000000000001'); raise exception 'Cashier updated followup'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','a1720000-0000-4000-8000-000000000001',true);
do $$
declare q uuid:='b1720000-0000-4000-8000-000000000001'; req uuid:='c1720000-0000-4000-8000-000000000001'; result jsonb;
begin
  assert public.actv_quote_followup(q)->>'state'='Borrador';
  begin update public.cotizaciones set estado='Aceptada' where id=q; raise exception 'Bypassed audit'; exception when insufficient_privilege then null; end;
  begin insert into public.cotizaciones(nombre_evento,estado) values('Fixture invalid','Aceptada'); raise exception 'Forged status insert'; exception when insufficient_privilege then null; end;
  result:=public.actv_set_quote_followup(q,0,'Enviada','Envío confirmado por personal',req);
  assert result @> '{"state":"Enviada","revision":1,"total":1}'::jsonb;
  assert public.actv_set_quote_followup(q,0,'Enviada','Envío confirmado por personal',req)=result;
  begin perform public.actv_set_quote_followup(q,0,'Aceptada','Changed payload',req); raise exception 'Changed replay'; exception when unique_violation then null; end;
  begin perform public.actv_set_quote_followup(q,0,'Aceptada','Other manager action',gen_random_uuid()); raise exception 'Accepted stale revision'; exception when serialization_failure then null; end;
  result:=public.actv_set_quote_followup(q,1,'Aceptada','Aceptación comunicada por cliente',gen_random_uuid());
  assert result @> '{"state":"Aceptada","revision":2,"total":2}'::jsonb;
  assert result->'rows'->0->>'previous_state'='Enviada';
  assert (public.actv_quote_history(0,25,'Follow-up fixture 172','reciente','Aceptada')->>'total')::int=1;
  assert (public.actv_quote_history(0,25,'Follow-up fixture 172','reciente','Borrador')->>'total')::int=0;
  assert (public.actv_quote_history(0,25,'Follow-up fixture 172','reciente')->>'total')::int=1;
  begin update public.cotizaciones set total=1 where id=q; raise exception 'Modified proposal after followup'; exception when check_violation then null; end;
  assert (select total=1200 from public.cotizaciones where id=q);
  begin perform public.actv_set_quote_followup(q,2,'Aceptada','Already same',gen_random_uuid()); raise exception 'Duplicate transition'; exception when invalid_parameter_value then null; end;
  assert public.actv_set_quote_followup(q,2,'Borrador','Corrección de seguimiento',gen_random_uuid())->>'revision'='3';
  assert jsonb_array_length(public.actv_quote_followup(q,1,1)->'rows')=1;
end $$;
reset role;
do $$ begin
  begin update actv_payments.quote_followups set note='Changed history' where quote_id='b1720000-0000-4000-8000-000000000001';
    raise exception 'Audit replaced'; exception when insufficient_privilege then null; end;
end $$;
rollback;
