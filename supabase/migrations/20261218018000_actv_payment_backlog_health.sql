begin;

-- Worker success means the job ran, not that every payment was resolved.
-- Keep counts and ages only. Abandoned reservations without provider
-- references are visible separately from orders requiring provider recovery.
create function actv_payments.expired_payment_orders(p_live_mode boolean)
returns table(order_id uuid,created_at timestamptz,expires_at timestamptz,provider_reference boolean)
language sql stable set search_path='' as $$
  select o.id,o.created_at,o.expires_at,
    (o.provider_session_id is not null or o.provider_payment_id is not null
      or o.mercadopago_preference_id is not null or o.mercadopago_claim_id is not null
      or o.mercadopago_payment_id is not null or exists(
        select from actv_payments.mercadopago_attempts a
        where a.order_id=o.id and (a.state in ('processing','action_required')
          or a.notice_payment_id is not null)
      ))
  from actv_payments.orders o
  where o.live_mode=p_live_mode and o.state='pending'
    and o.channel in ('online','terminal') and o.expires_at<=now()-interval '5 minutes'
$$;

create function actv_payments.overdue_mp_attempts(p_live_mode boolean)
returns table(order_id uuid,last_lookup_error text)
language sql stable set search_path='' as $$
  select a.order_id,a.last_lookup_error from actv_payments.mercadopago_attempts a
  join actv_payments.orders o on o.id=a.order_id
  where o.live_mode=p_live_mode and o.expires_at<=now()-interval '5 minutes'
    and (a.state in ('processing','action_required') or a.notice_payment_id is not null)
$$;

create function actv_payments.payment_backlog(p_live_mode boolean)
returns jsonb language sql stable set search_path='' as $$
  with expired as (
    select * from actv_payments.expired_payment_orders(p_live_mode)
  ), reviews as (
    select created_at from actv_payments.orders
    where live_mode=p_live_mode and state='review'
  ), mp_attempts as (
    select * from actv_payments.overdue_mp_attempts(p_live_mode)
  )
  select jsonb_build_object(
    'provider_orders_overdue',(select count(*) from expired where provider_reference),
    'expired_orders_without_provider_reference',(select count(*) from expired where not provider_reference),
    'orders_require_review',(select count(*) from reviews),
    'mercadopago_attempts_overdue',(select count(*) from mp_attempts),
    'mercadopago_lookup_unmatched_overdue',(select count(*) from mp_attempts
      where last_lookup_error='mercadopago_payment_not_found'),
    'oldest_provider_order_age_seconds',(select floor(extract(epoch from(now()-min(created_at))))::bigint
      from expired where provider_reference),
    'oldest_expired_without_provider_reference_seconds',(select floor(extract(epoch from(now()-min(expires_at))))::bigint
      from expired where not provider_reference),
    'oldest_review_order_age_seconds',(select floor(extract(epoch from(now()-min(created_at))))::bigint from reviews)
  )
$$;

create function actv_payments.payment_backlog_signals(p jsonb)
returns text[] language sql immutable set search_path='' as $$
  select coalesce(array_agg(signal order by signal),'{}')
  from (values ('provider_orders_overdue'),('orders_require_review'),
    ('mercadopago_attempts_overdue'),('mercadopago_lookup_unmatched_overdue')) v(signal)
  where (p->>signal)::bigint>0
$$;
revoke all on function actv_payments.expired_payment_orders(boolean),actv_payments.overdue_mp_attempts(boolean),
  actv_payments.payment_backlog(boolean),
  actv_payments.payment_backlog_signals(jsonb) from public,anon,authenticated,service_role;

-- Retain the manager's existing health projection and add a bounded queue of
-- original order IDs, deduplicated across the same three backlog categories.
-- The independent monitor still receives only aggregate counts and ages.
create or replace function public.actv_payment_health(p_live_mode boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_queue jsonb;
begin
  if not actv_payments.is_manager(auth.uid()) then
    raise exception 'No autorizado' using errcode='42501';
  end if;
  if p_live_mode is null then
    raise exception 'Se requiere el modo de pago' using errcode='22023';
  end if;
  with flags as (
    select order_id,true as expired,false as review,false as mp_pending,false as mp_unmatched
      from actv_payments.expired_payment_orders(p_live_mode) where provider_reference
    union all
    select id,false,true,false,false from actv_payments.orders where live_mode=p_live_mode and state='review'
    union all
    select order_id,false,false,true,last_lookup_error='mercadopago_payment_not_found'
      from actv_payments.overdue_mp_attempts(p_live_mode)
  ), cases as (
    select order_id,bool_or(expired) as expired,bool_or(review) as review,
      bool_or(mp_pending) as mp_pending,coalesce(bool_or(mp_unmatched),false) as mp_unmatched
      from flags group by order_id
  ), sample as (
    select cases.*,o.created_at,o.payment_provider
      from cases join actv_payments.orders o on o.id=cases.order_id
      order by o.created_at,cases.order_id limit 20
  )
  select jsonb_build_object('total',(select count(*) from cases),
    'orders',coalesce((select jsonb_agg(to_jsonb(s) order by s.created_at,s.order_id) from sample s),'[]'::jsonb))
    into v_queue;
  return actv_payments.payment_health(p_live_mode)||jsonb_build_object(
    'backlog',actv_payments.payment_backlog(p_live_mode),'backlog_queue',v_queue);
end $$;
revoke all on function public.actv_payment_health(boolean) from public,anon,authenticated,service_role;
grant execute on function public.actv_payment_health(boolean) to authenticated;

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

create or replace function public.actv_operational_health(p_live_mode boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_now timestamptz := now();
  v_sample actv_payments.health_samples;
  v_age bigint;
  v_signals text[] := '{}';
  v_worker record;
  v_backlog jsonb;
  v_cleanup bigint;
  v_failed_delivery bigint;
  v_delayed_delivery bigint;
begin
  if p_live_mode is null then
    raise exception 'Explicit health mode required' using errcode='22023';
  end if;

  select * into v_sample from actv_payments.health_samples
    where live_mode=p_live_mode order by observed_minute desc limit 1;
  if found then
    v_age := floor(extract(epoch from(v_now-v_sample.observed_minute)))::bigint;
    v_signals := v_sample.signals;
    if v_age>180 or v_age< -60 then
      v_signals := array_append(v_signals,'health_sampler_stale');
    end if;
  else
    v_signals := array_append(v_signals,'health_sampler_missing');
  end if;

  -- Sandbox must exercise both providers and evidence cleanup. Live Mercado
  -- Pago is currently excluded; monitor it whenever explicitly enabled.
  for v_worker in
    select expected.worker,expected.max_age,h.enabled_at,h.last_finished_at,
           h.last_succeeded_at,h.last_run_healthy
    from (values ('stripe_reconciliation',interval '5 minutes'),
                 ('mercadopago_reconciliation',interval '5 minutes'),
                 ('kit_evidence_cleanup',interval '26 hours')) expected(worker,max_age)
    left join actv_payments.worker_health h on h.worker=expected.worker and h.live_mode=p_live_mode
    where expected.worker<>'mercadopago_reconciliation' or not p_live_mode or h.enabled_at is not null
  loop
    if v_worker.enabled_at is null then
      v_signals := array_append(v_signals,v_worker.worker||'_not_enabled');
    elsif v_worker.last_succeeded_at is null or v_worker.last_succeeded_at<v_worker.enabled_at
       or v_worker.last_succeeded_at<v_now-v_worker.max_age then
      v_signals := array_append(v_signals,v_worker.worker||'_stale');
    end if;
    if v_worker.last_finished_at>=v_worker.enabled_at and v_worker.last_run_healthy is false then
      v_signals := array_append(v_signals,v_worker.worker||'_failed');
    end if;
  end loop;

  v_backlog:=actv_payments.payment_backlog(p_live_mode);
  v_signals:=v_signals||actv_payments.payment_backlog_signals(v_backlog);
  select count(*) into v_cleanup from actv_payments.evidence_cleanup
    where state='retry' or (state='deleting' and leased_until<v_now);
  select count(*) filter(where delivery_state='failed' and observed_at>=v_now-interval '24 hours'),
         count(*) filter(where delivery_state='pending' and observed_at<v_now-interval '5 minutes')
    into v_failed_delivery,v_delayed_delivery
    from actv_payments.health_incidents where live_mode=p_live_mode;

  if v_cleanup>0 then v_signals:=array_append(v_signals,'kit_evidence_cleanup_attention'); end if;
  if v_failed_delivery>0 then v_signals:=array_append(v_signals,'incident_delivery_failed'); end if;
  if v_delayed_delivery>0 then v_signals:=array_append(v_signals,'incident_delivery_delayed'); end if;

  select coalesce(array_agg(distinct signal order by signal),'{}') into v_signals from unnest(v_signals) signal;
  return jsonb_build_object(
    'mode',case when p_live_mode then 'live' else 'sandbox' end,
    'observed_at',v_now,'sample_age_seconds',v_age,'signals',v_signals,
    'backlog',v_backlog,
    'status',case when cardinality(v_signals)=0 then 'healthy' else 'degraded' end
  );
end $$;
revoke all on function public.actv_operational_health(boolean) from public,anon,authenticated,service_role;
grant execute on function public.actv_operational_health(boolean) to service_role;


notify pgrst,'reload schema';
commit;
