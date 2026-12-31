-- Synthetic role and freshness checks. No external receiver is contacted.
begin;
do $$ begin assert not has_table_privilege('authenticated','actv_payments.payment_case_history','SELECT,INSERT,UPDATE,DELETE'); end $$;
truncate actv_payments.health_samples,actv_payments.worker_health,actv_payments.health_incidents;
set local role service_role;
do $$ declare h jsonb; begin
  h:=public.actv_operational_health(false);
  assert h->>'status'='degraded';
  assert h->'signals' ? 'health_sampler_missing';
  assert h->'signals' ? 'mercadopago_reconciliation_not_enabled';
  begin
    perform public.actv_operational_health(null);
    raise exception 'Null mode accepted';
  exception when invalid_parameter_value then null; end;
end $$;
reset role;
insert into actv_payments.worker_health(live_mode,worker,enabled_at,last_finished_at,last_succeeded_at,last_run_healthy)
select false,worker,now()-interval '1 hour',now(),now(),true from
  (values('stripe_reconciliation'),('mercadopago_reconciliation'),('kit_evidence_cleanup')) w(worker);
insert into actv_payments.health_samples values(false,date_trunc('minute',now()),'{}','{}');
set local role service_role;
do $$ declare h jsonb; begin
  h:=public.actv_operational_health(false);
  assert h->>'mode'='sandbox';
  assert not (h->'signals' ? 'health_sampler_missing');
  assert not (h->'signals' ? 'stripe_reconciliation_stale');
  assert not (h->'signals' ? 'mercadopago_reconciliation_not_enabled');
  assert not (h->'signals' ? 'kit_evidence_cleanup_not_enabled');
  assert (h->>'status'='healthy')=(not exists(select 1 from jsonb_array_elements_text(h->'signals')));
  assert (h->>'sample_age_seconds')::integer between 0 and 59;
  assert (select count(*) from jsonb_object_keys(h))=6;
  assert (select count(*) from jsonb_object_keys(h->'backlog'))=8;
  assert public.actv_operational_health(true)->>'status'='degraded';
  assert public.actv_operational_health(true)->'signals' ? 'health_sampler_missing';
end $$;
reset role;
update actv_payments.health_samples set observed_minute=now()-interval '4 minutes' where not live_mode;
update actv_payments.worker_health set last_run_healthy=false where not live_mode and worker='stripe_reconciliation';
insert into actv_payments.health_incidents(live_mode,observed_at,signals,metrics,delivery_state) values
  (false,now()-interval '8 minutes',array['webhooks_overdue'],'{}','pending'),
  (false,now(),array['webhooks_overdue'],'{}','failed');
set local role service_role;
do $$ declare h jsonb; begin
  h:=public.actv_operational_health(false);
  assert h->'signals' ? 'health_sampler_stale';
  assert h->'signals' ? 'stripe_reconciliation_failed';
  assert h->'signals' ? 'incident_delivery_delayed';
  assert h->'signals' ? 'incident_delivery_failed';
  assert not (public.actv_operational_health(true)->'signals' ? 'incident_delivery_failed');
end $$;
reset role;
-- New fixtures distinguish a provider obligation from an abandoned reservation.
-- A processing attempt remains a reconciliation obligation even after closure.
create temp table backlog_before as select actv_payments.payment_backlog(false) sandbox,
  actv_payments.payment_backlog(true) live;
grant select on backlog_before to service_role;
update actv_payments.public_capture_configuration set sandbox_enabled=true where singleton;
update actv_payments.sales_control set paused=false;
insert into actv_payments.organizers(id,name,payment_provider_preference)
values ('b1800000-0000-4000-8000-000000000001','Backlog fixture','mercadopago');
insert into actv_payments.mercadopago_accounts(organizer_id,live_mode,collector_id,ready)
values ('b1800000-0000-4000-8000-000000000001',false,'180180001',true);
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1,nombre_precio_1,cupo_maximo,activo,folio_inicial)
values ('c1800000-0000-4000-8000-000000000001','Health backlog fixture',current_date+7,'ACTV','5K',100,'General',20,true,1);
insert into actv_payments.events(event_id,organizer_id,slug,live_mode,online_enabled,mercadopago_enabled)
values ('c1800000-0000-4000-8000-000000000001','b1800000-0000-4000-8000-000000000001','health-backlog-fixture',false,false,true);
do $$ declare fixture_order uuid; idx integer; begin
  for idx in 1..5 loop
    perform public.actv_reserve_mp_direct('c1800000-0000-4000-8000-000000000001',
      ('d1800000-0000-4000-8000-'||lpad(idx::text,12,'0'))::uuid,
      jsonb_build_array(jsonb_build_object('nombre','Fixture '||idx,'apellido','Runner','telefono','8685550100',
        'telefono_emergencia','8685550101','talla_playera','M','package',1)),
      'buyer'||idx||'@example.invalid','180180001',false);
    select id into strict fixture_order from actv_payments.orders
      where request_id=('d1800000-0000-4000-8000-'||lpad(idx::text,12,'0'))::uuid;
    if idx<>4 then
      update actv_payments.orders set expires_at=now()-interval '2 hours' where id=fixture_order;
    end if;
    if idx in (1,4,5) then
      insert into actv_payments.mercadopago_attempts(id,order_id,state,last_lookup_error)
      values(gen_random_uuid(),fixture_order,'processing','mercadopago_payment_not_found');
    end if;
    if idx=3 then update actv_payments.orders set state='review' where id=fixture_order; end if;
    if idx=5 then update actv_payments.orders set state='closed' where id=fixture_order; end if;
  end loop;
  perform actv_payments.observe_payment_health(false,false);
end $$;
set local role service_role;
do $$ declare h jsonb; b jsonb; before_sandbox jsonb; begin
  h:=public.actv_operational_health(false);
  b:=h->'backlog';
  select sandbox into before_sandbox from backlog_before;
  assert (b->>'provider_orders_overdue')::bigint=(before_sandbox->>'provider_orders_overdue')::bigint+1;
  assert (b->>'expired_orders_without_provider_reference')::bigint=(before_sandbox->>'expired_orders_without_provider_reference')::bigint+1;
  assert (b->>'orders_require_review')::bigint=(before_sandbox->>'orders_require_review')::bigint+1;
  assert (b->>'mercadopago_attempts_overdue')::bigint=(before_sandbox->>'mercadopago_attempts_overdue')::bigint+2;
  assert (b->>'mercadopago_lookup_unmatched_overdue')::bigint=(before_sandbox->>'mercadopago_lookup_unmatched_overdue')::bigint+2;
  assert (b->>'oldest_expired_without_provider_reference_seconds')::bigint>=7200;
  assert h->'signals' ? 'provider_orders_overdue';
  assert h->'signals' ? 'orders_require_review';
  assert h->'signals' ? 'mercadopago_lookup_unmatched_overdue';
  assert public.actv_operational_health(true)->'backlog'=(select live from backlog_before);
end $$;
reset role;
do $$ begin
  assert (select metrics->'backlog' from actv_payments.health_samples where not live_mode order by observed_minute desc limit 1)
    =actv_payments.payment_backlog(false);
  assert exists(select from actv_payments.health_incidents where not live_mode and delivery_state='disabled'
    and 'mercadopago_lookup_unmatched_overdue'=any(signals) and 'orders_require_review'=any(signals));
  assert (select count(*) from actv_payments.orders where event_id='c1800000-0000-4000-8000-000000000001' and state='pending')=3;
end $$;
-- The manager sees one actionable original order even when it has multiple
-- backlog flags, and can inspect the closed order with a late provider notice.
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data) values
 ('a1800000-0000-4000-8000-000000000001','health-manager@example.invalid',now(),'{}','{}'),
 ('a1800000-0000-4000-8000-000000000002','health-runner@example.invalid',now(),'{}','{}');
insert into actv_payments.staff(user_id,role) values('a1800000-0000-4000-8000-000000000001','manager');
insert into actv_payments.provider_events
  (account_id,live_mode,event_id,type,object_id,received_at,failure_code,last_provider_request_id)
values
  ('acct_Health',false,'evt_HealthRequest','account.updated','acct_Health',now()-interval '1 year','resource_missing','req_Sandbox'),
  ('acct_Health',true,'evt_HealthRequest','account.updated','acct_Health',now()-interval '1 year','resource_missing','req_Live');
create temp table expected_health_queue as select id as order_id,right(request_id::text,1)::int as scenario
 from actv_payments.orders where event_id='c1800000-0000-4000-8000-000000000001';
grant select on expected_health_queue to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','a1800000-0000-4000-8000-000000000001',true);
do $$ declare h jsonb; q jsonb; begin
  h:=public.actv_payment_health(false);
  assert public.actv_maintenance_overview(false)#>>'{health,mode}'='sandbox';
  assert public.actv_maintenance_overview(true)#>>'{health,mode}'='live';
  assert (public.actv_maintenance_overview(false)#>>'{health,backlog,orders_require_review}')::int>=1;
  assert (public.actv_maintenance_overview(false)#>>'{sales,paused}')::boolean=false;
  assert public.actv_maintenance_overview(false)->>'sample_at' is not null;
  assert public.actv_maintenance_overview(true)->>'sample_at' is null;
  assert not (public.actv_maintenance_overview(false)->'sales' ? 'changed_by');
  assert (select value->>'last_provider_request_id' from jsonb_array_elements(
    public.actv_payment_incident_page(false,0,1)#>'{webhooks,examples}')
    where value->>'event_id'='evt_HealthRequest')='req_Sandbox';
  q:=h->'backlog_queue'->'orders';
  assert public.actv_payment_incident_page(false,0,1)->'backlog_queue'->>'total'=h->'backlog_queue'->>'total';
  assert jsonb_array_length(public.actv_payment_incident_page(false,0,1)->'backlog_queue'->'orders')=1;
  assert public.actv_payment_incident_page(false,1,1)->'backlog_queue'->'orders'->0->>'order_id'=q->1->>'order_id';
  assert public.actv_payment_incident_page(false,0,1)->'cash_custody' ? 'prepared_refunds';
  begin
    perform public.actv_payment_incident_page(false,0,101); raise exception 'Unbounded incident page';
  exception when invalid_parameter_value then null; end;
  assert jsonb_array_length(q)<=20;
  assert h->'providers' ?& array['stripe','mercadopago'];
  assert (h#>>'{providers,mercadopago,unresolved}')::integer>0;
  assert public.actv_claim_payment_case((q->0->>'order_id')::uuid,false,true);
  assert public.actv_claim_payment_case((q->0->>'order_id')::uuid,false,true);
  assert (public.actv_payment_incident_page(false,0,1)#>>'{backlog_queue,orders,0,assigned_to_me}')::boolean;
  begin
    perform public.actv_claim_payment_case((q->0->>'order_id')::uuid,true,true);
    raise exception 'Manager crossed payment mode';
  exception when invalid_parameter_value then null; end;
  assert public.actv_claim_payment_case((q->0->>'order_id')::uuid,false,false);
  assert not (public.actv_payment_incident_page(false,0,1)#>>'{backlog_queue,orders,0,assigned_to_me}')::boolean;
  assert (select count(*) from jsonb_array_elements(q) x join expected_health_queue e on e.order_id=(x->>'order_id')::uuid)=3;
  assert (select count(*) from jsonb_array_elements(q) x join expected_health_queue e on e.order_id=(x->>'order_id')::uuid
    where e.scenario=1 and (x->>'expired')::boolean and (x->>'mp_unmatched')::boolean)=1;
  assert (select count(*) from jsonb_array_elements(q) x join expected_health_queue e on e.order_id=(x->>'order_id')::uuid
    where e.scenario=3 and (x->>'review')::boolean)=1;
  assert (select count(*) from jsonb_array_elements(q) x join expected_health_queue e on e.order_id=(x->>'order_id')::uuid
    where e.scenario=5 and (x->>'mp_pending')::boolean and not (x->>'expired')::boolean)=1;
  assert not exists(select from jsonb_array_elements(q) x where
    (select count(*) from jsonb_object_keys(x))<>20 or x - array[
      'order_id','expired','review','mp_pending','mp_unmatched','created_at','payment_provider','event_name','amount','currency',
      'refund_pending','fee_pending','refund_needs_reference','mp_10107','mp_conflict','age_minutes','organizer_name',
      'event_date','responsible','assigned_to_me']::text[] <> '{}'::jsonb);
  assert (select count(*) from jsonb_array_elements(q) x join expected_health_queue e on e.order_id=(x->>'order_id')::uuid
    where x->>'event_name'='Health backlog fixture' and (x->>'amount')::bigint=10000 and x->>'currency'='mxn')=3;
  assert not exists(select from jsonb_array_elements(public.actv_payment_health(true)->'backlog_queue'->'orders') x
    join expected_health_queue e on e.order_id=(x->>'order_id')::uuid);
end $$;
-- The sole operator cannot certify their own recovery, even with a forged command.
-- Other browser fixtures can leave more than a page of open cases.
-- The board returns ten per request, ordered by escalation, deadline and UUID.
create function pg_temp.health_case(mode boolean, target_source text) returns jsonb
language plpgsql security invoker as $$
declare
  board jsonb;
  page_start int := 0;
  item jsonb;
begin
  loop
    board := public.actv_incident_board(mode,jsonb_build_object('action','list','offset',page_start));
    select value into item from jsonb_array_elements(board->'cases') where value->>'source'=target_source;
    if found then return item; end if;
    exit when jsonb_array_length(board->'cases')=0;
    page_start := page_start + jsonb_array_length(board->'cases');
    exit when page_start >= (board->>'total')::int;
  end loop;
  raise exception 'Missing synthetic incident for %', target_source;
end $$;

do $$ declare board jsonb; item jsonb; begin
 item:=pg_temp.health_case(false,'order:'||(select order_id::text from expected_health_queue where scenario=3));
 assert not exists(select from jsonb_array_elements(public.actv_incident_board(true,'{"action":"list"}')->'cases') x where x->>'id'=item->>'id');
 if item->>'phase'='open' then
  board:=public.actv_incident_board(false,jsonb_build_object('action','assign','id',item->>'id','revision',item->'revision','note','Atención del titular'));
  item:=pg_temp.health_case(false,item->>'source');
 end if;
 assert item->>'phase'='assigned';
 board:=public.actv_incident_board(false,jsonb_build_object('action','ack','id',item->>'id','revision',item->'revision'));
 assert (public.actv_incident_board(false,jsonb_build_object('action','ack','id',item->>'id','revision',item->'revision'))->>'conflict')::boolean;
 begin perform public.actv_incident_board(false,'{"action":"verify"}'); raise exception 'Manual closure'; exception when invalid_parameter_value then null; end;
 begin perform public.actv_incident_board(false,jsonb_build_object('action','submit','id',item->>'id','revision',(item->>'revision')::int+1,'note','')); raise exception 'Missing note'; exception when invalid_parameter_value then null; end;
 begin delete from actv_payments.ops_case_events; raise exception 'Deleted audit'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','a1800000-0000-4000-8000-000000000002',true);
do $$ begin
  begin perform public.actv_incident_board(false,'{"action":"list"}'); raise exception 'Ordinary incident access';
  exception when insufficient_privilege then null; end;
  begin perform public.actv_payment_health(false); raise exception 'Ordinary account managed payment queue';
  exception when insufficient_privilege then null; end;
  begin perform public.actv_maintenance_overview(false); raise exception 'Ordinary account read maintenance evidence';
  exception when insufficient_privilege then null; end;
  begin perform public.actv_claim_payment_case(gen_random_uuid(),false,true); raise exception 'Runner assigned a case';
  exception when insufficient_privilege then null; end;
  begin perform public.actv_payment_incident_page(false,0,20); raise exception 'Ordinary account managed paginated payment queue';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
-- Enrollment queues an existing unresolved situation once, with no actual
-- delivery invocation. Failed notices remain observable and are not repeated
-- automatically just because the sampler runs again.
do $$ declare prior_count bigint; initial_id uuid; rearmed_id uuid; begin
  select count(*) into prior_count from actv_payments.health_incidents where not live_mode;
  perform actv_payments.observe_payment_health(false,true);
  select id into strict initial_id from actv_payments.health_incidents
    where not live_mode order by observed_at desc,id desc limit 1;
  assert (select count(*) from actv_payments.health_incidents where not live_mode)=prior_count+1;
  assert (select delivery_state from actv_payments.health_incidents where id=initial_id)='pending';
  assert (select net_request_id is null from actv_payments.health_incidents where id=initial_id);
  perform actv_payments.observe_payment_health(false,true);
  assert (select count(*) from actv_payments.health_incidents where not live_mode)=prior_count+1;
  update actv_payments.health_incidents set delivery_state='failed' where id=initial_id;
  perform actv_payments.observe_payment_health(false,true);
  assert (select count(*) from actv_payments.health_incidents where not live_mode)=prior_count+1;
  assert public.actv_operational_health(false)->'signals' ? 'incident_delivery_failed';
  perform actv_payments.observe_payment_health(false,false);
  perform actv_payments.observe_payment_health(false,true);
  assert (select count(*) from actv_payments.health_incidents where not live_mode)=prior_count+2;
  select id into strict rearmed_id from actv_payments.health_incidents where not live_mode order by observed_at desc,id desc limit 1;
  assert (select delivery_state from actv_payments.health_incidents where id=rearmed_id)='pending';
  -- The schedule script disables queued notifications before stopping delivery.
  -- If reenabled before another sample, restore the interrupted notification.
  update actv_payments.health_incidents set delivery_state='disabled' where id=rearmed_id;
  perform actv_payments.observe_payment_health(false,true);
  assert (select count(*) from actv_payments.health_incidents where not live_mode)=prior_count+3;
  assert not exists(select from actv_payments.health_incidents where net_request_id is not null);
end $$;
set local role anon;
do $$ begin
  begin perform public.actv_operational_health(false); raise exception 'Anonymous health access';
  exception when insufficient_privilege then null; end;
  begin perform public.actv_maintenance_overview(false); raise exception 'Anonymous maintenance access';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role authenticated;
do $$ begin
  begin perform public.actv_operational_health(false); raise exception 'Ordinary account health access';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
