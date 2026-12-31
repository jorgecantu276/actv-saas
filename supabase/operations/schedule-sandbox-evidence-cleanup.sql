-- Manual opt-in for ACTV-Staging only. No migration installs a job.
-- Owner supplies the matching sandbox project reference as a session setting
-- and the dedicated ACTV_EVIDENCE_CLEANUP_SECRET in Vault. No inline token.
do $enroll$
declare
  project constant text:='fwbvbppwixzbearrlsza';
  v_job bigint;
begin
  if current_setting('actv.sandbox_project_ref',true) is distinct from project
    or current_database()<>'postgres'
    or exists(select from actv_payments.events where live_mode)
    or exists(select from actv_payments.orders where live_mode)
    or exists(select from actv_payments.worker_health where live_mode and enabled_at is not null)
  then raise exception 'Expected isolated ACTV-Staging'; end if;
  if (select count(*) from vault.decrypted_secrets where name='actv_sandbox_evidence_cleanup_secret'
        and length(decrypted_secret)>=32 and decrypted_secret !~ '[[:cntrl:][:space:]]')<>1
  then raise exception 'Configure the dedicated sandbox cleanup credential in Vault'; end if;

  -- Resolve the credential at execution time, including after rotation. Never
  -- accept an arbitrary destination from Vault. The SQL claim enforces holds
  -- and the approved retention period, including a no-op without a policy.
  select cron.schedule('actv-sandbox-evidence-cleanup','17 */6 * * *',$job$
    select net.http_post(
      url:='https://fwbvbppwixzbearrlsza.supabase.co/functions/v1/actv-evidence-cleanup',
      headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||decrypted_secret),
      body:='{}'::jsonb,timeout_milliseconds:=29500)
    from vault.decrypted_secrets
    where name='actv_sandbox_evidence_cleanup_secret' and length(decrypted_secret)>=32
      and decrypted_secret !~ '[[:cntrl:][:space:]]'
      and not exists(select from actv_payments.events where live_mode)
      and not exists(select from actv_payments.orders where live_mode)
  $job$) into strict v_job;
  if not exists(select from cron.job where jobid=v_job and active and username=current_user)
  then raise exception 'Cleanup schedule is not active'; end if;

  -- Enrolling does not manufacture a successful heartbeat.
  insert into actv_payments.worker_health as h(live_mode,worker,enabled_at)
    values(false,'kit_evidence_cleanup',now())
    on conflict(live_mode,worker) do update set enabled_at=coalesce(h.enabled_at,excluded.enabled_at);
end $enroll$;
