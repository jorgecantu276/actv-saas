begin;

create table actv_payments.mercadopago_chargebacks (
  case_id text primary key check (case_id ~ '^[1-9][0-9]{0,18}$'),
  payment_hint text,
  collector_hint text,
  version bigint not null default 1,
  check_after timestamptz not null default clock_timestamp(),
  attempts integer not null default 0,
  last_error text,
  verified_collector text,
  verified_payments text[],
  coverage_applied boolean,
  verified_at timestamptz
);
alter table actv_payments.mercadopago_chargebacks enable row level security;
revoke all on actv_payments.mercadopago_chargebacks from public,anon,authenticated,service_role;
create index on actv_payments.mercadopago_chargebacks (check_after);

create function public.actv_queue_mp_chargeback(p_case text,p_payment text,p_collector text)
returns void language sql security definer set search_path='' as $$
  insert into actv_payments.mercadopago_chargebacks(case_id,payment_hint,collector_hint)
  values(p_case,p_payment,p_collector)
  on conflict(case_id) do update set
    payment_hint=coalesce(excluded.payment_hint,mercadopago_chargebacks.payment_hint),
    collector_hint=coalesce(excluded.collector_hint,mercadopago_chargebacks.collector_hint),
    version=mercadopago_chargebacks.version+1,check_after=clock_timestamp(),attempts=0,last_error=null;
$$;

create function public.actv_claim_mp_chargeback()
returns jsonb language plpgsql security definer set search_path='' as $$
declare job actv_payments.mercadopago_chargebacks; binding uuid; sole_collector text;
begin
  select * into job from actv_payments.mercadopago_chargebacks
    where check_after<=clock_timestamp() order by check_after,case_id limit 1 for update skip locked;
  if not found then return null; end if;
  update actv_payments.mercadopago_chargebacks
    set attempts=least(job.attempts+1,15),
      check_after=clock_timestamp()+make_interval(mins=>least(240,2*(1<<least(job.attempts,7))))
    where case_id=job.case_id returning * into job;

  if job.verified_collector is null and job.collector_hint is null and job.payment_hint is null then
    select case when count(distinct c.collector_id)=1 then min(c.collector_id) end into sole_collector
      from actv_payments.mercadopago_credentials c
      join actv_payments.mercadopago_accounts a using (organizer_id,live_mode,collector_id)
      where not c.live_mode and not c.needs_reauthorization and a.ready;
  end if;
  -- The notification hints choose OAuth credentials. They never select which orders to hold.
  select o.id into binding from actv_payments.orders o
    join actv_payments.mercadopago_attempts a on a.order_id=o.id and a.payment_id=o.mercadopago_payment_id
    join actv_payments.mercadopago_credentials c on c.organizer_id=o.organizer_id
      and c.live_mode=o.live_mode and c.collector_id=o.mercadopago_collector_id
    where o.mercadopago_direct and not o.live_mode and not c.needs_reauthorization
      and (case when job.verified_collector is not null then c.collector_id=job.verified_collector
        when job.collector_hint is not null then c.collector_id=job.collector_hint
        when job.payment_hint is not null then a.payment_id=job.payment_hint
        else c.collector_id=sole_collector end)
    order by (a.payment_id=job.payment_hint) desc nulls last,o.created_at desc limit 1;
  return jsonb_build_object('case_id',job.case_id,'version',job.version,'lease',job.check_after,'order_id',binding);
end $$;

create function public.actv_note_mp_chargeback(p_case text,p_version bigint,p_lease timestamptz,p_error text)
returns void language sql security definer set search_path='' as $$
  update actv_payments.mercadopago_chargebacks set last_error=left(p_error,80)
    where case_id=p_case and version=p_version and check_after=p_lease;
$$;

create function public.actv_apply_mp_chargeback(
  p_case text,p_version bigint,p_lease timestamptz,p_collector text,p_payments text[],p_coverage boolean
) returns integer language plpgsql security definer set search_path='' as $$
declare bound record; affected integer:=0;
begin
  perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
  perform 1 from actv_payments.mercadopago_chargebacks
    where case_id=p_case and version=p_version and check_after=p_lease
    and (verified_collector is null or verified_collector=p_collector) for update;
  if not found then return 0; end if;

  for bound in
    select o.id,a.id as attempt_id,a.payment_id
      from actv_payments.orders o
      join actv_payments.mercadopago_attempts a on a.order_id=o.id and a.payment_id=o.mercadopago_payment_id
      join actv_payments.captures c on c.order_id=o.id and c.provider_payment_id=a.payment_id and not c.live_mode
      where not o.live_mode and o.mercadopago_direct and o.mercadopago_collector_id=p_collector
        and a.payment_id=any(p_payments)
      order by o.id for update of o
  loop
    -- Coverage is recorded for review. Only an explicit resolution workflow may clear a hold.
    perform public.actv_apply_mp_direct(bound.attempt_id,bound.payment_id,'disputed',0,null,null);
    affected:=affected+1;
  end loop;

  if affected>0 then
    update actv_payments.mercadopago_chargebacks
      set check_after='infinity',last_error=null,verified_at=clock_timestamp(),
        verified_collector=p_collector,verified_payments=p_payments,coverage_applied=p_coverage
      where case_id=p_case;
  else
    update actv_payments.mercadopago_chargebacks set last_error='mercadopago_chargeback_without_bound_capture'
      where case_id=p_case;
  end if;
  return affected;
end $$;

revoke all on function public.actv_queue_mp_chargeback(text,text,text), public.actv_claim_mp_chargeback(),
  public.actv_note_mp_chargeback(text,bigint,timestamptz,text),
  public.actv_apply_mp_chargeback(text,bigint,timestamptz,text,text[],boolean)
  from public,anon,authenticated;
grant execute on function public.actv_queue_mp_chargeback(text,text,text), public.actv_claim_mp_chargeback(),
  public.actv_note_mp_chargeback(text,bigint,timestamptz,text),
  public.actv_apply_mp_chargeback(text,bigint,timestamptz,text,text[],boolean) to service_role;

notify pgrst,'reload schema';
commit;
