-- Synthetic role and freshness checks. No external receiver is contacted.
begin;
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
  assert (select count(*) from jsonb_object_keys(h))=5;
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
set local role anon;
do $$ begin
  begin perform public.actv_operational_health(false); raise exception 'Anonymous health access';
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
