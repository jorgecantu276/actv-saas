begin;
-- The proof is consumed once across all app replicas even during provider convergence.
create table actv_payments.public_admission_tokens (
  token_digest text primary key check (token_digest ~ '^[a-f0-9]{64}$'),
  consumed_at timestamptz not null default clock_timestamp()
);
alter table actv_payments.public_admission_tokens enable row level security;
revoke all on actv_payments.public_admission_tokens from public, anon, authenticated, service_role;
create index actv_public_admission_consumed_at on actv_payments.public_admission_tokens(consumed_at);
create function public.actv_consume_public_admission(p_digest text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  delete from actv_payments.public_admission_tokens where consumed_at < clock_timestamp() - interval '10 minutes';
  insert into actv_payments.public_admission_tokens(token_digest) values(p_digest) on conflict do nothing;
  return found;
end $$;
revoke all on function public.actv_consume_public_admission(text) from public, anon, authenticated;
grant execute on function public.actv_consume_public_admission(text) to service_role;
-- The Next API verifies admission before using the service role; no direct public bypass.
revoke all on function public.actv_submit_quote_request(uuid,text,text,text,text,text,date,integer,text) from public, anon, authenticated;
grant execute on function public.actv_submit_quote_request(uuid,text,text,text,text,text,date,integer,text) to service_role;
notify pgrst,'reload schema';
commit;
