-- One team, three paid participants, one base folio; isolated provider fixtures.
begin;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data) values
 ('a1760000-0000-4000-8000-000000000001','relay-admin@example.invalid',now(),'{}','{}'),
 ('a1760000-0000-4000-8000-000000000002','relay-organizer@example.invalid',now(),'{}','{}'),
 ('a1760000-0000-4000-8000-000000000003','relay-outsider@example.invalid',now(),'{}','{}');
insert into actv_payments.staff(user_id,role) values ('a1760000-0000-4000-8000-000000000001','manager');
insert into actv_payments.organizers(id,name) values ('b1760000-0000-4000-8000-000000000001','Synthetic relay organizer');
insert into actv_payments.members(organizer_id,user_id,payment_admin) values ('b1760000-0000-4000-8000-000000000001','a1760000-0000-4000-8000-000000000002',true);
insert into actv_payments.accounts(organizer_id,live_mode,account_id,ready) values ('b1760000-0000-4000-8000-000000000001',false,'acct_relay176',true);
insert into actv_payments.mercadopago_accounts values ('b1760000-0000-4000-8000-000000000001',false,'176176176',true);
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1,nombre_precio_1,precio_2,nombre_precio_2,cupo_maximo,folio_inicial)
select ('c1760000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'Fixture relays '||n,current_date+5,'ACTV','5K',100,'General',150,'Especial',5,1 from generate_series(1,3) n;
insert into actv_payments.events(event_id,organizer_id,slug)
select ('c1760000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'b1760000-0000-4000-8000-000000000001','relay-176-'||n from generate_series(1,3) n;
update actv_payments.sales_control set paused=false;
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','a1760000-0000-4000-8000-000000000003',true);
do $$ begin
  begin perform public.actv_set_online_relay('c1760000-0000-4000-8000-000000000001',3); raise exception 'Unrelated user configured relay'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','a1760000-0000-4000-8000-000000000002',true);
do $$ begin
  assert (public.actv_set_online_relay('c1760000-0000-4000-8000-000000000001',3)->>'online_relay_size')::integer=3;
  begin perform public.actv_set_online_relay('c1760000-0000-4000-8000-000000000001',6); raise exception 'Relay larger than event accepted'; exception when invalid_parameter_value then null; end;
end $$;
select set_config('request.jwt.claim.sub','a1760000-0000-4000-8000-000000000001',true);
do $$ begin
  assert (public.actv_set_online_relay('c1760000-0000-4000-8000-000000000002',3)->>'online_relay_size')::integer=3;
  assert public.actv_set_online_relay('c1760000-0000-4000-8000-000000000003',null)->>'online_relay_size' is null;
end $$;
reset role;
update actv_payments.events set online_enabled=true where event_id in ('c1760000-0000-4000-8000-000000000001','c1760000-0000-4000-8000-000000000003');
update actv_payments.events set mercadopago_enabled=true where event_id='c1760000-0000-4000-8000-000000000002';
set local role service_role;
do $$ declare
  stripe_event constant uuid:='c1760000-0000-4000-8000-000000000001';
  mp_event constant uuid:='c1760000-0000-4000-8000-000000000002';
  ordinary constant uuid:='c1760000-0000-4000-8000-000000000003';
  stripe_request constant uuid:='d1760000-0000-4000-8000-000000000001';
  mp_request constant uuid:='d1760000-0000-4000-8000-000000000002';
  ordinary_request constant uuid:='d1760000-0000-4000-8000-000000000003';
  team jsonb; group_items jsonb; stripe_order jsonb; mp_order jsonb; sale jsonb; id uuid; attempt uuid;
begin
  select jsonb_agg(jsonb_build_object('nombre','Runner '||i,'apellido','Fixture','telefono','8685550100','telefono_emergencia','8685550101','talla_playera','M','package',case when i=3 then 2 else 1 end,'relay_size',3) order by i) into team from generate_series(1,3)i;
  select jsonb_agg(value-'relay_size') into group_items from jsonb_array_elements(team);
  assert (public.actv_catalog(stripe_event,null)->>'online_relay_size')::integer=3;
  begin perform public.actv_reserve_stripe_elements(stripe_event,gen_random_uuid(),team-2,'buyer@example.invalid',false); raise exception 'Short team accepted'; exception when check_violation then null; end;
  begin perform public.actv_reserve_stripe_elements(stripe_event,gen_random_uuid(),group_items,'buyer@example.invalid',false); raise exception 'Missing explicit relay marker accepted'; exception when check_violation then null; end;
  begin perform public.actv_reserve_stripe_elements(ordinary,gen_random_uuid(),team,'buyer@example.invalid',false); raise exception 'Relay accepted on ordinary race'; exception when check_violation then null; end;
  stripe_order:=public.actv_reserve_stripe_elements(stripe_event,stripe_request,team,'buyer@example.invalid',false);
  assert (stripe_order->>'amount')::bigint=35000;
  assert stripe_order=public.actv_reserve_stripe_elements(stripe_event,stripe_request,team,'buyer@example.invalid',false);
  assert stripe_order=public.actv_recover_stripe_elements(stripe_request,stripe_event,false);
  begin perform public.actv_reserve_stripe_elements(stripe_event,gen_random_uuid(),team,'buyer@example.invalid',false); raise exception 'Capacity consumed by incomplete competing team'; exception when raise_exception then if sqlerrm<>'Cupo agotado' then raise; end if; end;
  id:=(stripe_order->>'order_id')::uuid;
  perform public.actv_authorize_provider_attempt(id,'online_intent','canonical');
  perform public.actv_attach_stripe_elements(id,'acct_relay176',false,'pi_relay176');
  sale:=public.actv_confirm_stripe(id,'acct_relay176',false,'pi_relay176',35000,'mxn',null,'ch_relay176');
  assert sale->>'state'='issued' and jsonb_array_length(sale->'registrations')=3;
  assert sale=public.actv_confirm_stripe(id,'acct_relay176',false,'pi_relay176',35000,'mxn',null,'ch_relay176');
  mp_order:=public.actv_reserve_mp_direct(mp_event,mp_request,team,'buyer@example.invalid','176176176',false);
  assert (mp_order->>'amount')::bigint=35000;
  assert mp_order=public.actv_reserve_mp_direct(mp_event,mp_request,team,'buyer@example.invalid','176176176',false);
  assert mp_order=public.actv_recover_mp_direct(mp_request,mp_event,false);
  id:=(mp_order->>'order_id')::uuid;
  attempt:=(public.actv_begin_mp_direct(id)->>'id')::uuid;
  sale:=public.actv_apply_mp_direct(attempt,'1760000001','captured',0,(mp_order->>'application_fee_amount')::bigint,0);
  assert sale->>'state'='issued' and jsonb_array_length(sale->'registrations')=3;
  assert sale=public.actv_apply_mp_direct(attempt,'1760000001','captured',0,(mp_order->>'application_fee_amount')::bigint,0);
  sale:=public.actv_reserve_stripe_elements(ordinary,ordinary_request,group_items,'buyer@example.invalid',false);
  id:=(sale->>'order_id')::uuid;
  perform public.actv_authorize_provider_attempt(id,'online_intent','canonical');
  perform public.actv_attach_stripe_elements(id,'acct_relay176',false,'pi_ordinary176');
  sale:=public.actv_confirm_stripe(id,'acct_relay176',false,'pi_ordinary176',35000,'mxn',null,'ch_ordinary176');
  assert sale->>'state'='issued' and jsonb_array_length(sale->'registrations')=3;
end $$;
reset role;
do $$ declare row record; begin
  for row in select o.relay,o.event_id,o.item_count,o.amount,
    array_agg(r.folio_asignado order by i.number) folios
    from actv_payments.orders o join actv_payments.items i on i.order_id=o.id join public.inscripciones r on r.actv_order_item_id=i.id
    where o.event_id in ('c1760000-0000-4000-8000-000000000001','c1760000-0000-4000-8000-000000000002','c1760000-0000-4000-8000-000000000003') group by o.id
  loop
    assert row.item_count=3 and row.amount=35000;
    if row.relay then
      assert row.folios[1]~'-A$' and row.folios[2]~'-B$' and row.folios[3]~'-C$';
      assert left(row.folios[1],-2)=left(row.folios[2],-2) and left(row.folios[2],-2)=left(row.folios[3],-2);
    else
      assert row.event_id='c1760000-0000-4000-8000-000000000003';
      assert not (row.folios[1]~'-[A-Z]$' or row.folios[2]~'-[A-Z]$' or row.folios[3]~'-[A-Z]$');
      assert row.folios[1]<>row.folios[2] and row.folios[2]<>row.folios[3];
    end if;
  end loop;
  assert (select count(*) from actv_payments.orders where event_id in ('c1760000-0000-4000-8000-000000000001','c1760000-0000-4000-8000-000000000002','c1760000-0000-4000-8000-000000000003'))=3;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','a1760000-0000-4000-8000-000000000001',true);
do $$ begin
  begin perform public.actv_set_online_relay('c1760000-0000-4000-8000-000000000001',null); raise exception 'Changed existing contract'; exception when check_violation then null; end;
end $$;
reset role;
rollback;
