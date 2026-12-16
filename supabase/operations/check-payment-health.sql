-- Run as a database owner in the selected Supabase project.
-- Pass -v actv_live_mode=false for sandbox or -v actv_live_mode=:'actv_live_mode'::boolean for live to psql.
\if :{?actv_live_mode}
\else
  \echo 'Set actv_live_mode to false for staging or true for live.'
  \quit
\endif
begin read only;
set local statement_timeout = '10s';
select jsonb_pretty(actv_payments.payment_health(:'actv_live_mode'::boolean)) as actv_payment_health;
select observed_minute,signals,metrics
from actv_payments.health_samples
where live_mode=:'actv_live_mode'::boolean order by observed_minute desc limit 10;
select id,observed_at,signals,delivery_state,delivery_attempts,delivery_http_status
from actv_payments.health_incidents
where live_mode=:'actv_live_mode'::boolean order by observed_at desc,id limit 20;
select worker,enabled_at,last_finished_at,last_succeeded_at,last_run_healthy
from actv_payments.worker_health
where live_mode=:'actv_live_mode'::boolean order by worker;
commit;
