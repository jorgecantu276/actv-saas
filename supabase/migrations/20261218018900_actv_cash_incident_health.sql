begin;

-- Distinguish interrupted custody from an ordinary in-progress counter sale.
create function actv_payments.cash_custody_health(p_live_mode boolean) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object(
    'overdue_tenders',(select count(*) from actv_payments.orders o
      left join actv_payments.cash_tender_intents t on t.order_id=o.id
      where o.live_mode=p_live_mode and o.channel='cash' and o.state='pending'
        and (o.expires_at<=now() or t.state='retained')),
    'overdue_refunds',(select count(*) from actv_payments.cash_refund_preparations q
      join actv_payments.participant_refund_requests r on r.id=q.request_id
      join actv_payments.orders o on o.id=r.order_id
      where o.live_mode=p_live_mode and r.status in ('requested','pending','requires_action')
        and q.prepared_at<=now()-interval '10 minutes'))
$$;
revoke all on function actv_payments.cash_custody_health(boolean) from public,anon,authenticated,service_role;

create or replace function actv_payments.observe_payment_health(p_live_mode boolean,p_notify boolean)
returns void language plpgsql set search_path='' as $$
declare
  v_now timestamptz:=now();
  v_minute timestamptz:=date_trunc('minute',v_now);
  v_health jsonb;
  v_previous text[];
  v_previous_notify boolean;
  v_previous_delivery text;
  v_signals text[]:='{}';
  v_metrics jsonb;
  v_overdue bigint;
  v_missing_folios bigint;
  v_failed_payouts bigint;
  v_failing_refunds bigint;
  v_oldest_refund timestamptz;
  v_backlog jsonb;
  v_cash jsonb;
  v_workers jsonb := '{}'::jsonb;
  v_worker record;
  v_last_progress timestamptz;
begin
  if p_live_mode is null or p_notify is null then
    raise exception 'Explicit payment mode and notification setting required' using errcode='22023';
  end if;
  if not pg_try_advisory_xact_lock(17941002,p_live_mode::integer) then return; end if;
  select signals,(metrics->>'notifications_enabled')::boolean into v_previous,v_previous_notify from actv_payments.health_samples
    where live_mode=p_live_mode order by observed_minute desc limit 1;
  select delivery_state into v_previous_delivery from actv_payments.health_incidents
    where live_mode=p_live_mode order by observed_at desc,id desc limit 1;

  v_health:=actv_payments.payment_health(p_live_mode);
  v_cash:=actv_payments.cash_custody_health(p_live_mode);
  v_overdue:=(v_health#>>'{webhooks,overdue}')::bigint;
  v_missing_folios:=(v_health#>>'{counts,captured_without_eligible_folios}')::bigint;
  v_failing_refunds:=(v_health#>>'{refund_recovery,failed}')::bigint;
  v_oldest_refund:=(v_health#>>'{refund_recovery,oldest_requested_at}')::timestamptz;
  -- An old failed payout can remain failed even after Stripe creates a replacement.
  select count(*) into v_failed_payouts
  from actv_payments.settlements s
  where s.live_mode=p_live_mode and s.state='failed'
    and (s.recorded_at>=v_now-interval '24 hours' or exists (
      select from actv_payments.provider_events e
      where e.live_mode=s.live_mode and e.account_id=s.account_id
        and e.object_id=s.payout_id and e.type='payout.failed'
        and e.received_at>=v_now-interval '24 hours'
    ));

  if (v_cash->>'overdue_tenders')::bigint>0 or (v_cash->>'overdue_refunds')::bigint>0 then
    v_signals:=array_append(v_signals,'cash_custody_attention');
  end if;
  if v_overdue>0 then v_signals:=array_append(v_signals,'webhooks_overdue'); end if;
  if v_missing_folios>0 then v_signals:=array_append(v_signals,'captured_without_eligible_folios'); end if;
  if v_failing_refunds>0 or v_oldest_refund<=v_now-interval '10 minutes' then
    v_signals:=array_append(v_signals,'refund_recovery_attention');
  end if;
  if v_failed_payouts>0 then v_signals:=array_append(v_signals,'failed_payouts_last_24h'); end if;

  v_backlog:=actv_payments.payment_backlog(p_live_mode);
  v_signals:=v_signals||actv_payments.payment_backlog_signals(v_backlog);

  for v_worker in
    select worker,enabled_at,last_finished_at,last_succeeded_at,last_run_healthy
    from actv_payments.worker_health
    where live_mode=p_live_mode and enabled_at is not null order by worker
  loop
    v_last_progress:=greatest(v_worker.enabled_at,v_worker.last_succeeded_at);
    if v_last_progress<=v_now-(case v_worker.worker
      when 'stripe_reconciliation' then interval '5 minutes'
      when 'mercadopago_reconciliation' then interval '5 minutes'
      else interval '26 hours' end) then
      v_signals:=array_append(v_signals,v_worker.worker||'_stale');
    end if;
    if v_worker.last_finished_at>=v_worker.enabled_at and v_worker.last_run_healthy is false then
      v_signals:=array_append(v_signals,v_worker.worker||'_failed');
    end if;
    v_workers:=v_workers||jsonb_build_object(v_worker.worker,jsonb_build_object(
      'last_finished_at',v_worker.last_finished_at,'last_succeeded_at',v_worker.last_succeeded_at
    ));
  end loop;

  v_metrics:=jsonb_build_object(
    'webhooks_pending',(v_health#>>'{webhooks,pending}')::bigint,
    'webhooks_overdue',v_overdue,
    'webhooks_failed',(v_health#>>'{webhooks,failed}')::bigint,
    'oldest_webhook_age_seconds',(v_health#>>'{webhooks,oldest_age_seconds}')::bigint,
    'captured_without_eligible_folios',v_missing_folios,
    'refund_recovery_pending',(v_health#>>'{refund_recovery,pending}')::bigint,
    'refund_recovery_failed',v_failing_refunds,
    'oldest_pending_refund_age_seconds',floor(extract(epoch from(v_now-v_oldest_refund)))::bigint,
    'oldest_overdue_order_age_seconds',v_backlog->'oldest_provider_order_age_seconds',
    'backlog',v_backlog,
    'cash_custody',v_cash,
    'notifications_enabled',p_notify,
    'workers',v_workers,
    'failed_payouts_last_24h',v_failed_payouts
  );
  insert into actv_payments.health_samples values(p_live_mode,v_minute,v_signals,v_metrics)
  on conflict(live_mode,observed_minute) do update
    set signals=excluded.signals,metrics=excluded.metrics;

  -- First enrollment must surface current open incidents even when their signal
  -- set is unchanged. Do not create another incident each minute on a failed
  -- delivery; the existing delivery retry budget and health signals own it.
  -- A previously disabled pending delivery also needs a new incident on rearm.
  if coalesce(v_previous,'{}')<>v_signals or (p_notify and cardinality(v_signals)>0
    and (v_previous_notify is false or coalesce(v_previous_delivery,'disabled')='disabled')) then
    insert into actv_payments.health_incidents(live_mode,observed_at,signals,metrics,delivery_state)
      values(p_live_mode,clock_timestamp(),v_signals,v_metrics,case when p_notify then 'pending' else 'disabled' end);
  end if;

  delete from actv_payments.health_samples
    where live_mode=p_live_mode and observed_minute<v_minute-interval '7 days';
  delete from actv_payments.health_incidents
    where live_mode=p_live_mode and observed_at<v_now-interval '30 days';
end $$;

notify pgrst,'reload schema';
commit;
