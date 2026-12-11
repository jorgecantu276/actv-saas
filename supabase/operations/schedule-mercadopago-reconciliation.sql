-- Install only on the selected ACTV sandbox after configuring these Vault entries.
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

do $$
declare worker_url text; worker_secret text;
begin
  select decrypted_secret into worker_url from vault.decrypted_secrets where name='actv_mp_reconcile_url';
  select decrypted_secret into worker_secret from vault.decrypted_secrets where name='actv_mp_reconcile_secret';
  if worker_url is null or worker_url !~ '^https://[a-z0-9]+\.supabase\.co/functions/v1/actv-mercadopago-reconcile$'
    or worker_secret is null or length(worker_secret)<32 then
    raise exception 'Configure the Mercado Pago sandbox worker URL and secret in Vault first.';
  end if;
end $$;

select cron.schedule('actv-mercadopago-reconciliation','* * * * *', $cron$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name='actv_mp_reconcile_url'),
    headers := jsonb_build_object('Content-Type','application/json','x-actv-mp-reconcile-secret',
      (select decrypted_secret from vault.decrypted_secrets where name='actv_mp_reconcile_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 29500
  )
$cron$);
