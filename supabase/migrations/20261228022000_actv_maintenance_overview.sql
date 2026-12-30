begin;

-- The interactive dashboard uses a manager session. The independent probe
-- keeps its separate service-role contract. Return aggregate evidence only.
create function public.actv_maintenance_overview(p_live_mode boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  sample actv_payments.health_samples;
begin
  if auth.uid() is null or not actv_payments.is_manager(auth.uid()) then
    raise insufficient_privilege using message='No autorizado';
  end if;
  select * into sample from actv_payments.health_samples
    where live_mode=p_live_mode order by observed_minute desc limit 1;
  return jsonb_build_object(
    'health',public.actv_operational_health(p_live_mode),
    'sales',(select jsonb_build_object('paused',paused,'changed_at',changed_at)
      from actv_payments.sales_control where singleton),
    'sample_at',sample.observed_minute,
    'sample',jsonb_build_object(
      'webhooks_overdue',sample.metrics->'webhooks_overdue',
      'captured_without_eligible_folios',sample.metrics->'captured_without_eligible_folios',
      'refund_recovery_failed',sample.metrics->'refund_recovery_failed',
      'failed_payouts_last_24h',sample.metrics->'failed_payouts_last_24h',
      'notifications_enabled',sample.metrics->'notifications_enabled'),
    'workers',coalesce((select jsonb_agg(jsonb_build_object('worker',worker,'enabled_at',enabled_at,
      'last_finished_at',last_finished_at,'last_succeeded_at',last_succeeded_at,'last_run_healthy',last_run_healthy)
      order by worker) from actv_payments.worker_health where live_mode=p_live_mode),'[]'::jsonb)
  );
end $$;
revoke all on function public.actv_maintenance_overview(boolean) from public,anon,authenticated,service_role;
grant execute on function public.actv_maintenance_overview(boolean) to authenticated;
notify pgrst,'reload schema';
commit;
