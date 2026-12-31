-- Optional manual operation. Never run as part of a migration or sandbox setup.
-- Supply the origin out of band with SET LOCAL actv.mp_servicing_origin in
-- the same transaction, after independently verifying the destination.
-- Requires pg_net, pg_cron and Vault. The job never stores a secret in cron.
do $install$
declare
  origin text := current_setting('actv.mp_servicing_origin',true);
  credential text;
begin
  if origin is null or origin !~ '^https://[a-z0-9]{20}\.supabase\.co$'
     or origin = 'https://fwbvbppwixzbearrlsza.supabase.co'
     or exists(select from cron.job where jobname='actv-mercadopago-reconciliation' and active)
  then raise exception 'An independently approved servicing project is required'; end if;
  select decrypted_secret into strict credential from vault.decrypted_secrets
    where name='actv_mp_live_reconcile_secret';
  if credential is null or length(credential)<32 or exists(
    select from vault.decrypted_secrets where name='actv_mp_reconcile_secret' and decrypted_secret=credential)
  then raise exception 'A dedicated servicing secret is required'; end if;
  perform cron.schedule('actv-mp-existing-obligations','* * * * *',format($job$
    select net.http_post(
      url := %L,
      headers := jsonb_build_object('Content-Type','application/json','x-actv-mp-reconcile-secret',v.decrypted_secret),
      body := '{}'::jsonb, timeout_milliseconds := 29500)
    from vault.decrypted_secrets v
    where v.name='actv_mp_live_reconcile_secret' and length(v.decrypted_secret)>=32
      and not exists(select from vault.decrypted_secrets s where s.name='actv_mp_reconcile_secret'
        and s.decrypted_secret=v.decrypted_secret)
  $job$, origin||'/functions/v1/actv-mercadopago-reconcile'));
end $install$;
