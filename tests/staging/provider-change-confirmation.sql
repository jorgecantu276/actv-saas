begin;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data) values
 ('a1830100-0000-4000-8000-000000000001','manager18301@example.invalid',now(),'{}','{}'),
 ('a1830100-0000-4000-8000-000000000002','outsider18301@example.invalid',now(),'{}','{}');
insert into public.perfiles(id,email,rol)
  select id,email,'Sin acceso' from auth.users where email like '%18301@example.invalid' on conflict(id) do nothing;
insert into actv_payments.organizers(id,name,payment_provider_preference)
values ('b1830100-0000-4000-8000-000000000001','Synthetic provider organizer','stripe');
insert into actv_payments.members(organizer_id,user_id,payment_admin) values ('b1830100-0000-4000-8000-000000000001','a1830100-0000-4000-8000-000000000001',true);
insert into actv_payments.payment_owners(organizer_id,user_id,assigned_by,reason)
values('b1830100-0000-4000-8000-000000000001','a1830100-0000-4000-8000-000000000001',
 'a1830100-0000-4000-8000-000000000003','Synthetic owner');
insert into actv_payments.accounts(organizer_id,live_mode,account_id,ready) values
 ('b1830100-0000-4000-8000-000000000001',false,'acct_provider18301',true);
insert into actv_payments.mercadopago_accounts values ('b1830100-0000-4000-8000-000000000001',false,'1830118301',true);
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1,nombre_precio_1,cupo_maximo,folio_inicial)
values
 ('c1830100-0000-4000-8000-000000000001','Synthetic MP capable',current_date+3,'ACTV','5K',100,'General',100,1),
 ('c1830100-0000-4000-8000-000000000002','Synthetic Stripe only',current_date+4,'ACTV','5K',100,'General',100,1);
insert into actv_payments.events(event_id,organizer_id,slug,online_enabled)
values
 ('c1830100-0000-4000-8000-000000000001','b1830100-0000-4000-8000-000000000001','provider-18301-a',true),
 ('c1830100-0000-4000-8000-000000000002','b1830100-0000-4000-8000-000000000001','provider-18301-b',true);
update actv_payments.events set online_provider='stripe' where organizer_id='b1830100-0000-4000-8000-000000000001';
update actv_payments.sales_control set paused=false;
set local role service_role;
select set_config('actv_test.provider_order',public.actv_reserve_stripe_elements(
 'c1830100-0000-4000-8000-000000000002','d1830100-0000-4000-8000-000000000001',
 '[{"nombre":"Fixture","apellido":"Runner","telefono":"8685550100","telefono_emergencia":"8685550101","talla_playera":"M","package":1}]',
 'pending18301@example.invalid',false)->>'order_id',true);
reset role;
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','a1830100-0000-4000-8000-000000000002',true);
do $$ begin
  begin perform public.actv_preview_organizer_payment_provider('c1830100-0000-4000-8000-000000000001','mercadopago');
    raise exception 'Outsider received provider impact'; exception when insufficient_privilege then null; end;
end $$;
reset role;
insert into actv_payments.members(organizer_id,user_id)
  values('b1830100-0000-4000-8000-000000000001','a1830100-0000-4000-8000-000000000002');
set local role authenticated;
do $$ begin
  assert public.actv_operations_event('c1830100-0000-4000-8000-000000000001')->>'can_manage'='true';
  begin perform public.actv_preview_organizer_payment_provider('c1830100-0000-4000-8000-000000000001','mercadopago');
    raise exception 'Editor accessed seller controls'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','a1830100-0000-4000-8000-000000000001',true);
do $$ declare
  selected constant uuid:='c1830100-0000-4000-8000-000000000001';
  affected constant uuid:='c1830100-0000-4000-8000-000000000002';
  preview jsonb;
begin
  begin perform public.actv_set_organizer_payment_provider_guarded(affected,'mercadopago','stripe',array[affected]);
    raise exception 'Pending order lost routing'; exception when sqlstate 'PT409' then null; end;
  preview:=public.actv_preview_organizer_payment_provider(selected,'mercadopago');
  assert preview->>'provider'='stripe';
  assert jsonb_array_length(preview->'affected_races')=1 and preview#>>'{affected_races,0,id}'=selected::text;
  begin perform public.actv_set_organizer_payment_provider(selected,'mercadopago');
    raise exception 'Unconfirmed change was accepted'; exception when sqlstate 'PT409' then null; end;
  begin perform public.actv_set_organizer_payment_provider_guarded(selected,'mercadopago','stripe',array[affected]);
    raise exception 'Wrong affected race confirmed'; exception when sqlstate 'PT409' then null; end;
  begin perform public.actv_set_organizer_payment_provider_guarded(selected,'mercadopago',null,array[affected]);
    raise exception 'Stale preference confirmed'; exception when sqlstate 'PT409' then null; end;
  assert (public.actv_set_organizer_payment_provider_guarded(selected,'mercadopago','stripe',array[selected])->>'provider')='mercadopago';
end $$;
reset role;
do $$ begin
  assert (select count(*)=1 and bool_and(affected_races#>>'{0,id}'='c1830100-0000-4000-8000-000000000001')
    from actv_payments.organizer_provider_change_audit where organizer_id='b1830100-0000-4000-8000-000000000001');
  begin update actv_payments.events set online_enabled=true where event_id='c1830100-0000-4000-8000-000000000001';
    raise exception 'Incompatible channel opened'; exception when check_violation then null; end;
end $$;
set local role service_role;
do $$ declare id uuid:=current_setting('actv_test.provider_order')::uuid; begin
  assert public.actv_catalog('c1830100-0000-4000-8000-000000000002',null)->'payment_providers'='["stripe"]'::jsonb;
  assert public.actv_catalog('c1830100-0000-4000-8000-000000000001',null)->'payment_providers' is null;
  assert public.actv_authorize_provider_attempt(id,'online_intent','canonical');
  perform public.actv_attach_stripe_elements(id,'acct_provider18301',false,'pi_provider18301');
  assert public.actv_confirm_stripe(id,'acct_provider18301',false,'pi_provider18301',10000,'mxn',null,'ch_provider18301')->>'state'='issued';
end $$;
reset role;
rollback;
