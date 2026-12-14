begin;

alter table actv_payments.mercadopago_attempts
  add column retry_after timestamptz,
  add column lookup_failures integer not null default 0 check (lookup_failures between 0 and 12),
  add column last_lookup_error text;

create or replace function public.actv_claim_mp_direct(p_order_id uuid,p_live_mode boolean) returns jsonb
language sql security definer set search_path='' as $$
  with due as (
    select a.id from actv_payments.mercadopago_attempts a join actv_payments.orders o on o.id=a.order_id
    where o.live_mode=p_live_mode and (p_order_id is null or o.id=p_order_id)
      and (a.state in ('processing','action_required') or a.notice_payment_id is not null)
      and (a.checked_at is null or a.checked_at<now()-interval '15 seconds')
      and (a.checked_at is null or a.retry_after is null or a.retry_after<=now())
    order by a.checked_at nulls first,a.created_at limit 1 for update of a skip locked
  ), claimed as (
    update actv_payments.mercadopago_attempts a set checked_at=now() from due where a.id=due.id returning a.*
  ) select to_jsonb(claimed) || jsonb_build_object('order',actv_payments.mp_direct_order(order_id)) from claimed
$$;

create function public.actv_note_mp_direct_lookup(
  p_attempt_id uuid,p_checked_at timestamptz,p_notice_version bigint,p_failure text
) returns void
language sql security definer set search_path='' as $$
  update actv_payments.mercadopago_attempts a set
    lookup_failures=case when p_failure is null then 0 else least(12,a.lookup_failures+1) end,
    last_lookup_error=left(p_failure,80),
    retry_after=case when p_failure is not null then
      clock_timestamp()+make_interval(secs=>least(600,15*(1<<least(a.lookup_failures,6)))+random()*5)
    end
  where a.id=p_attempt_id and a.checked_at=p_checked_at and a.notice_version=p_notice_version;
$$;

revoke all on function public.actv_note_mp_direct_lookup(uuid,timestamptz,bigint,text) from public,anon,authenticated;
grant execute on function public.actv_note_mp_direct_lookup(uuid,timestamptz,bigint,text) to service_role;

notify pgrst,'reload schema';
commit;
