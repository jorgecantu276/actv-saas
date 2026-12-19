-- Red-team R01: one active online order per contact across both providers,
-- rotating emails bounded to a quarter of a large race, exact retries and
-- normal payment authorization, cancellation and expiry release.
begin;
insert into actv_payments.organizers(id,name) values ('a1830000-0000-4000-8000-000000000001','Synthetic hold organizer');
insert into actv_payments.accounts(organizer_id,live_mode,account_id,ready) values ('a1830000-0000-4000-8000-000000000001',false,'acct_hold183',true);
insert into actv_payments.mercadopago_accounts values ('a1830000-0000-4000-8000-000000000001',false,'183183183',true);
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1,nombre_precio_1,cupo_maximo,folio_inicial)
values ('b1830000-0000-4000-8000-000000000001','Synthetic holds',current_date+3,'ACTV','5K',100,'General',100,1);
insert into actv_payments.events(event_id,organizer_id,slug,online_enabled,mercadopago_enabled)
values ('b1830000-0000-4000-8000-000000000001','a1830000-0000-4000-8000-000000000001','hold-183',true,true);
update actv_payments.sales_control set paused=false;
set local role service_role;
do $$ declare
  race constant uuid:='b1830000-0000-4000-8000-000000000001';
  req constant uuid:='c1830000-0000-4000-8000-000000000001';
  team jsonb; first_order jsonb; other jsonb; id uuid; mp_id uuid; mp_req uuid; i integer;
begin
  select jsonb_agg(jsonb_build_object('nombre','Runner '||n,'apellido','Fixture','telefono','8685550100',
    'telefono_emergencia','8685550101','talla_playera','M','package',1)) into team from generate_series(1,20)n;
  first_order:=public.actv_reserve_stripe_elements(race,req,team,'same@example.invalid',false);
  id:=(first_order->>'order_id')::uuid;
  assert first_order=public.actv_reserve_stripe_elements(race,req,team,'same@example.invalid',false);
  assert (first_order->>'expires_at')::timestamptz-(first_order->>'created_at')::timestamptz=interval '10 minutes';
  begin perform public.actv_reserve_stripe_elements(race,gen_random_uuid(),team,'SAME@example.invalid',false);
    raise exception 'Duplicate online hold accepted'; exception when sqlstate 'PT429' then
      assert sqlerrm='Ya hay una reserva activa con este correo'; end;
  begin perform public.actv_reserve_mp_direct(race,gen_random_uuid(),jsonb_build_array(team->0),'same@example.invalid','183183183',false);
    raise exception 'Other provider bypassed buyer budget'; exception when sqlstate 'PT429' then
      assert sqlerrm='Ya hay una reserva activa con este correo'; end;
  assert public.actv_authorize_provider_attempt(id,'online_intent','canonical');
  other:=public.actv_recover_stripe_elements(req,race,false);
  assert (other->>'expires_at')::timestamptz-(other->>'created_at')::timestamptz=interval '45 minutes';
  assert public.actv_authorize_provider_attempt(id,'online_intent','canonical');
  assert other=public.actv_recover_stripe_elements(req,race,false);
  -- Five distinct identities can use the remaining shared pending capacity.
  for i in 1..5 loop
    mp_req:=gen_random_uuid();
    other:=public.actv_reserve_mp_direct(race,mp_req,jsonb_build_array(team->0),'other'||i||'@example.invalid','183183183',false);
  end loop;
  mp_id:=(other->>'order_id')::uuid;
  assert (other->>'expires_at')::timestamptz-(other->>'created_at')::timestamptz=interval '10 minutes';
  begin perform public.actv_reserve_stripe_elements(race,gen_random_uuid(),jsonb_build_array(team->0),'rotated@example.invalid',false);
    raise exception 'Race hold budget bypassed'; exception when sqlstate 'PT429' then
      assert sqlerrm='Hay cupo temporalmente reservado sin pagar'; end;
  -- Original buyer can complete authorization despite saturation.
  perform public.actv_begin_mp_direct(mp_id);
  other:=public.actv_recover_mp_direct(mp_req,race,false);
  assert (other->>'expires_at')::timestamptz-(other->>'created_at')::timestamptz=interval '45 minutes';
  perform public.actv_close_stripe_elements(id,'acct_hold183',false,null);
  other:=public.actv_reserve_stripe_elements(race,gen_random_uuid(),team,'same@example.invalid',false);
  assert (other->>'state')='pending';
  perform set_config('actv_test.expired_order',other->>'order_id',true);
  -- Once a held order expires it can be replaced, never revived after expiry.
end $$;
reset role;
do $$ begin
  assert (select coalesce(sum(item_count),0)=25 from actv_payments.orders where event_id='b1830000-0000-4000-8000-000000000001' and state='pending');
end $$;
update actv_payments.orders set expires_at=now()-interval '1 minute'
where event_id='b1830000-0000-4000-8000-000000000001' and buyer_email='same@example.invalid' and state='pending';
set local role service_role;
do $$ declare expired_id uuid; race constant uuid:='b1830000-0000-4000-8000-000000000001'; new_order jsonb; begin
  expired_id:=current_setting('actv_test.expired_order')::uuid;
  begin perform public.actv_authorize_provider_attempt(expired_id,'online_intent','canonical');
    raise exception 'Expired reservation revived'; exception when check_violation then assert sqlerrm='Reserva vencida'; end;
  new_order:=public.actv_reserve_stripe_elements(race,gen_random_uuid(),
    '[{"nombre":"Fixture","apellido":"Runner","telefono":"8685550100","telefono_emergencia":"8685550101","talla_playera":"M","package":1}]',
    'same@example.invalid',false);
  assert new_order->>'state'='pending';
end $$;
reset role;
do $$ begin
  assert (select count(*)=0 from public.inscripciones where evento_id='b1830000-0000-4000-8000-000000000001');
end $$;
rollback;
