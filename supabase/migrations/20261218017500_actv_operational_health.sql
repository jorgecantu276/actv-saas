begin;

-- Independent monitor reads only a bounded aggregate. The app's dedicated
-- monitor credential never grants access to payment or participant records.
create function public.actv_operational_health(p_live_mode boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_now timestamptz := now();
  v_sample actv_payments.health_samples;
  v_age bigint;
  v_signals text[] := '{}';
  v_worker record;
  v_reviews bigint;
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

  select count(*) into v_reviews from actv_payments.orders where live_mode=p_live_mode and state='review';
  select count(*) into v_cleanup from actv_payments.evidence_cleanup
    where state='retry' or (state='deleting' and leased_until<v_now);
  select count(*) filter(where delivery_state='failed' and observed_at>=v_now-interval '24 hours'),
         count(*) filter(where delivery_state='pending' and observed_at<v_now-interval '5 minutes')
    into v_failed_delivery,v_delayed_delivery
    from actv_payments.health_incidents where live_mode=p_live_mode;
  if v_reviews>0 then v_signals:=array_append(v_signals,'orders_require_review'); end if;
  if v_cleanup>0 then v_signals:=array_append(v_signals,'kit_evidence_cleanup_attention'); end if;
  if v_failed_delivery>0 then v_signals:=array_append(v_signals,'incident_delivery_failed'); end if;
  if v_delayed_delivery>0 then v_signals:=array_append(v_signals,'incident_delivery_delayed'); end if;

  select coalesce(array_agg(distinct signal order by signal),'{}') into v_signals from unnest(v_signals) signal;
  return jsonb_build_object(
    'mode',case when p_live_mode then 'live' else 'sandbox' end,
    'observed_at',v_now,'sample_age_seconds',v_age,'signals',v_signals,
    'status',case when cardinality(v_signals)=0 then 'healthy' else 'degraded' end
  );
end $$;
revoke all on function public.actv_operational_health(boolean) from public,anon,authenticated,service_role;
grant execute on function public.actv_operational_health(boolean) to service_role;

notify pgrst,'reload schema';
commit;
