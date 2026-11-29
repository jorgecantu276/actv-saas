begin;

create table actv_payments.worker_health (
  live_mode boolean not null,
  worker text not null check (worker in ('stripe_reconciliation','kit_evidence_cleanup')),
  enabled_at timestamptz,
  last_finished_at timestamptz,
  last_succeeded_at timestamptz,
  last_run_healthy boolean,
  primary key (live_mode,worker)
);
revoke all on actv_payments.worker_health from public,anon,authenticated,service_role;

create function public.actv_record_worker_health(p_live_mode boolean,p_worker text,p_healthy boolean)
returns void language plpgsql security definer set search_path='' as $$
declare
  v_finished timestamptz:=clock_timestamp();
begin
  if p_live_mode is null or p_worker is null or p_healthy is null then
    raise exception 'Explicit worker, mode and outcome required' using errcode='22023';
  end if;
  insert into actv_payments.worker_health as h
    (live_mode,worker,last_finished_at,last_succeeded_at,last_run_healthy)
  values(p_live_mode,p_worker,v_finished,case when p_healthy then v_finished end,p_healthy)
  on conflict(live_mode,worker) do update set
    last_finished_at=greatest(h.last_finished_at,excluded.last_finished_at),
    last_succeeded_at=greatest(h.last_succeeded_at,excluded.last_succeeded_at),
    last_run_healthy=case when excluded.last_finished_at>=coalesce(h.last_finished_at,'-infinity'::timestamptz)
      then excluded.last_run_healthy else h.last_run_healthy end;
end $$;
revoke all on function public.actv_record_worker_health(boolean,text,boolean) from public,anon,authenticated;
grant execute on function public.actv_record_worker_health(boolean,text,boolean) to service_role;

create or replace function actv_payments.observe_payment_health(p_live_mode boolean,p_notify boolean)
returns void language plpgsql set search_path='' as $$
declare
  v_now timestamptz:=now();
  v_minute timestamptz:=date_trunc('minute',v_now);
  v_health jsonb;
  v_previous text[];
  v_signals text[]:='{}';
  v_metrics jsonb;
  v_overdue bigint;
  v_missing_folios bigint;
  v_failed_payouts bigint;
  v_failing_refunds bigint;
  v_oldest_refund timestamptz;
  v_oldest_order timestamptz;
  v_workers jsonb := '{}'::jsonb;
  v_worker record;
  v_last_progress timestamptz;
begin
  if p_live_mode is null or p_notify is null then
    raise exception 'Explicit Stripe mode and notification setting required' using errcode='22023';
  end if;
  if not pg_try_advisory_xact_lock(17941002,p_live_mode::integer) then return; end if;
  select signals into v_previous from actv_payments.health_samples
    where live_mode=p_live_mode order by observed_minute desc limit 1;

  v_health:=actv_payments.payment_health(p_live_mode);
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

  if v_overdue>0 then v_signals:=array_append(v_signals,'webhooks_overdue'); end if;
  if v_missing_folios>0 then v_signals:=array_append(v_signals,'captured_without_eligible_folios'); end if;
  if v_failing_refunds>0 or v_oldest_refund<=v_now-interval '10 minutes' then
    v_signals:=array_append(v_signals,'refund_recovery_attention');
  end if;
  if v_failed_payouts>0 then v_signals:=array_append(v_signals,'failed_payouts_last_24h'); end if;

  select min(o.created_at) into v_oldest_order
  from actv_payments.orders o
  where o.live_mode=p_live_mode and o.state='pending'
    and o.channel in ('online','terminal')
    and coalesce(o.provider_session_id,o.provider_payment_id) is not null
    and o.expires_at<=v_now-interval '5 minutes';
  if v_oldest_order is not null then
    v_signals:=array_append(v_signals,'provider_orders_overdue');
  end if;

  for v_worker in
    select worker,enabled_at,last_finished_at,last_succeeded_at,last_run_healthy
    from actv_payments.worker_health
    where live_mode=p_live_mode and enabled_at is not null order by worker
  loop
    v_last_progress:=greatest(v_worker.enabled_at,v_worker.last_succeeded_at);
    if v_last_progress<=v_now-(case v_worker.worker
      when 'stripe_reconciliation' then interval '5 minutes' else interval '26 hours' end) then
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
    'oldest_overdue_order_age_seconds',floor(extract(epoch from(v_now-v_oldest_order)))::bigint,
    'workers',v_workers,
    'failed_payouts_last_24h',v_failed_payouts
  );
  insert into actv_payments.health_samples values(p_live_mode,v_minute,v_signals,v_metrics)
  on conflict(live_mode,observed_minute) do update
    set signals=excluded.signals,metrics=excluded.metrics;

  if coalesce(v_previous,'{}')<>v_signals then
    insert into actv_payments.health_incidents(live_mode,observed_at,signals,metrics,delivery_state)
      values(p_live_mode,v_now,v_signals,v_metrics,case when p_notify then 'pending' else 'disabled' end);
  end if;

  delete from actv_payments.health_samples
    where live_mode=p_live_mode and observed_minute<v_minute-interval '7 days';
  delete from actv_payments.health_incidents
    where live_mode=p_live_mode and observed_at<v_now-interval '30 days';
end $$;

commit;
