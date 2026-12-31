-- Disposable PostgreSQL only. Exercise seven concurrent alarms and require
-- positive evidence before the real aggregate is allowed to become healthy.
begin;
set local plpgsql.check_asserts=on;
do $test$
declare
  org uuid:=gen_random_uuid(); event uuid:=gen_random_uuid(); stripe_event uuid:=gen_random_uuid();
  actor uuid; buyer jsonb:='[{"nombre":"Health","apellido":"Test","telefono":"8685550100","telefono_emergencia":"8685550101","talla_playera":"M","package":1}]';
  v_orders uuid[]:='{}'; attempts uuid[]:='{}'; requests uuid[]:='{}';
  o uuid; a uuid; r uuid; claimed jsonb; h jsonb; n integer; i integer; p text;
begin
  select user_id into strict actor from actv_payments.staff where role='manager' and active;
  assert not has_function_privilege('authenticated','public.actv_acquire_mp_dispatch(uuid,boolean)','execute');
  assert not has_function_privilege('anon','public.actv_acquire_mp_dispatch(uuid,boolean)','execute');
  insert into actv_payments.organizers(id,name,payment_provider_preference) values(org,'Recovery sandbox','mercadopago');
  insert into actv_payments.mercadopago_accounts(organizer_id,live_mode,collector_id,ready) values(org,false,'330224001',true);
  insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1,nombre_precio_1,cupo_maximo,activo,folio_inicial)
    select x,'Incident sandbox',current_date+7,'ACTV','5K',100,'General',40,true,1 from unnest(array[event,stripe_event]) x;
  insert into actv_payments.events(event_id,organizer_id,slug,live_mode,online_enabled,mercadopago_enabled,sandbox_fee_per_folio)
    values(event,org,'recovery-mp',false,false,true,0),
    (stripe_event,'00000000-0000-4000-8000-000000000ac7','recovery-stripe',false,true,false,0);
  insert into actv_payments.worker_health(live_mode,worker,enabled_at)
    values(false,'stripe_reconciliation',now()),(false,'mercadopago_reconciliation',now()),(false,'kit_evidence_cleanup',null)
    on conflict(live_mode,worker) do update set enabled_at=excluded.enabled_at;
  perform public.actv_record_worker_health(false,'stripe_reconciliation',true);
  perform public.actv_record_worker_health(false,'mercadopago_reconciliation',true);

  for i in 1..21 loop
    o:=(public.actv_reserve_mp_direct(event,gen_random_uuid(),buyer,'buyer'||i||'@example.invalid','330224001',false)->>'order_id')::uuid;
    claimed:=public.actv_acquire_mp_dispatch(o,false);
    assert (claimed->>'send')::boolean;
    a:=(claimed->>'id')::uuid;
    assert not (public.actv_acquire_mp_dispatch(o,false)->>'send')::boolean;
    v_orders[i]:=o; attempts[i]:=a;
    update actv_payments.orders set expires_at=now()-interval '1 hour' where id=o;
    if i<=18 then
      update actv_payments.mercadopago_attempts set checked_at=now()-interval '1 hour' where id=a;
      claimed:=public.actv_claim_mp_direct(o,false);
      perform public.actv_note_mp_direct_lookup(a,(claimed->>'checked_at')::timestamptz,0,'mercadopago_payment_not_found');
    elsif i=19 then
      -- Crash after the definitive input rejection was recorded.
      perform public.actv_note_mp_submission_outcome(a,false,'card_input_rejected',400,'bad_request',array['2006']);
    end if;
  end loop;
  -- Two paid reservations can no longer be fulfilled. Neither may issue.
  update public.eventos set activo=false where id=event;
  for i in 20..21 loop
    p:='799000'||i;
    assert public.actv_apply_mp_direct(attempts[i],p,'captured',0,0,0)->>'state'='review';
    r:=(public.actv_admin_begin_refund(actor,false,v_orders[i],'late_payment',false)#>>'{refund_request,id}')::uuid;
    requests[i]:=r;
    assert public.actv_admin_record_mp_refund(actor,v_orders[i],r,'899000'||i,p,'pending')='pending';
  end loop;
  o:=(public.actv_reserve_stripe_elements(stripe_event,gen_random_uuid(),buyer,'late@example.invalid',false)->>'order_id')::uuid;
  perform public.actv_attach_stripe_elements(o,'acct_stagingfixture',false,'pi_late123');
  perform public.actv_close_stripe_elements(o,'acct_stagingfixture',false,'pi_late123');
  update actv_payments.orders set expires_at=now()-interval '1 hour' where id=o;
  assert public.actv_confirm_stripe(o,'acct_stagingfixture',false,'pi_late123',10000,'mxn',null,'ch_late123')->>'state'='review';
  r:=(public.actv_admin_begin_refund(actor,false,o,'late_payment',false)#>>'{refund_request,id}')::uuid;
  assert public.actv_record_admin_refund(false,o,r,'re_late123','pending')='pending';
  update actv_payments.refund_requests set requested_at=now()-interval '30 minutes',recovery_after=now()-interval '1 minute'
    where id=r or id=any(requests);
  perform actv_payments.observe_payment_health(false,false);
  h:=public.actv_operational_health(false);
  assert h->'signals'=to_jsonb(array['captured_without_eligible_folios','kit_evidence_cleanup_not_enabled',
    'mercadopago_attempts_overdue','mercadopago_lookup_unmatched_overdue','orders_require_review',
    'provider_orders_overdue','refund_recovery_attention']),h::text;
  assert h->'backlog' @> '{"provider_orders_overdue":19,"mercadopago_attempts_overdue":19,"mercadopago_lookup_unmatched_overdue":18,"orders_require_review":3}',h::text;

  assert public.actv_close_expired_mp_orders(100)=1;
  assert public.actv_close_expired_mp_orders(100)=0;
  assert (select state from actv_payments.orders where id=v_orders[19])='closed';
  assert (select count(*) from actv_payments.orders where id=any(v_orders) and state='pending')=18;
  -- No charge is inferred from a missing search. Simulate subsequent bound,
  -- authenticated terminal responses from the seller, never a second POST.
  for i in 1..18 loop
    perform public.actv_apply_mp_direct(attempts[i],'699000'||i,'rejected',0,null,0);
  end loop;
  assert public.actv_close_expired_mp_orders(100)=18;
  assert public.actv_close_expired_mp_orders(100)=0;
  assert not exists(select from actv_payments.captures where order_id=any(v_orders[1:19]));
  assert public.actv_operational_health(false)->>'status'='degraded';

  for n in 1..2 loop
    claimed:=public.actv_claim_mp_known_refund();
    i:=case when claimed->>'id'=requests[20]::text then 20 else 21 end;
    assert (claimed->>'attempt_id')::uuid=attempts[i] and claimed->>'payment_id'='799000'||i;
    assert claimed->>'provider_refund_id'='899000'||i and claimed->>'collector'='330224001';
    begin
      perform public.actv_record_mp_scoped_refund(requests[i],attempts[i],'99999999','succeeded');
      raise exception 'Wrong refund ID accepted';
    exception when check_violation then null; end;
    assert public.actv_record_mp_scoped_refund(requests[i],attempts[i],'899000'||i,'succeeded')->>'status'='succeeded';
    assert public.actv_record_mp_scoped_refund(requests[i],attempts[i],'899000'||i,'pending')->>'status'='succeeded';
  end loop;
  assert public.actv_claim_mp_known_refund() is null;
  assert public.actv_claim_refund_recovery(false,2)#>>'{0,id}'=r::text;
  assert public.actv_record_admin_refund(false,o,r,'re_late123','succeeded')='succeeded';
  assert (select count(*) from actv_payments.orders where state='voided' and id in (o,v_orders[20],v_orders[21]))=3;
  assert not exists(select from public.inscripciones where evento_id in (event,stripe_event));
  perform actv_payments.observe_payment_health(false,false);
  assert public.actv_operational_health(false)->'signals'='["kit_evidence_cleanup_not_enabled"]'::jsonb;
  -- Exercise enrollment separately from a successful empty cleanup run.
  update actv_payments.worker_health set enabled_at=now(),last_succeeded_at=null where worker='kit_evidence_cleanup' and not live_mode;
  assert public.actv_operational_health(false)->'signals' ? 'kit_evidence_cleanup_stale';
  assert public.actv_evidence_claim_cleanup() is null;
  perform public.actv_record_worker_health(false,'kit_evidence_cleanup',true);
  perform actv_payments.observe_payment_health(false,false);
  h:=public.actv_operational_health(false);
  assert h->>'status'='healthy' and h->'signals'='[]'::jsonb,h::text;
end $test$;
rollback;
