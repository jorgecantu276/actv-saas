begin;

-- Preserve old writers while providing a rate-limit deadline to the new
-- worker. A newer webhook version or lease wins over a late lookup result.
create function public.actv_defer_mp_direct_lookup(
  p_attempt_id uuid, p_checked_at timestamptz, p_notice_version bigint, p_failure text, p_wait integer
) returns void language plpgsql security definer set search_path='' as $$
begin
  perform public.actv_note_mp_direct_lookup(p_attempt_id,p_checked_at,p_notice_version,p_failure);
  update actv_payments.mercadopago_attempts set
    retry_after=greatest(retry_after,clock_timestamp()+make_interval(secs=>least(3600,greatest(1,p_wait))))
    where id=p_attempt_id and checked_at=p_checked_at and notice_version=p_notice_version;
end $$;

create function public.actv_defer_mp_chargeback(
  p_case text, p_version bigint, p_lease timestamptz, p_error text, p_wait integer
) returns void language sql security definer set search_path='' as $$
  update actv_payments.mercadopago_chargebacks set last_error=left(p_error,80),
    check_after=greatest(check_after,clock_timestamp()+make_interval(secs=>least(3600,greatest(1,p_wait))))
    where case_id=p_case and version=p_version and check_after=p_lease
$$;

create function public.actv_defer_mp_refund_lookup(
  p_request uuid, p_refund text, p_lease timestamptz, p_wait integer
) returns void language sql security definer set search_path='' as $$
  update actv_payments.participant_refund_requests r set recovery_after=
    greatest(r.recovery_after,clock_timestamp()+make_interval(secs=>least(3600,greatest(1,p_wait))))
  from actv_payments.orders o
  where r.id=p_request and r.provider_refund_id=p_refund and r.recovery_after=p_lease
    and r.status in ('requested','pending','requires_action') and o.id=r.order_id
    and o.payment_provider='mercadopago' and o.mercadopago_direct and not o.live_mode
$$;

revoke all on function public.actv_defer_mp_direct_lookup(uuid,timestamptz,bigint,text,integer),
  public.actv_defer_mp_chargeback(text,bigint,timestamptz,text,integer),
  public.actv_defer_mp_refund_lookup(uuid,text,timestamptz,integer) from public,anon,authenticated;
grant execute on function public.actv_defer_mp_direct_lookup(uuid,timestamptz,bigint,text,integer),
  public.actv_defer_mp_chargeback(text,bigint,timestamptz,text,integer),
  public.actv_defer_mp_refund_lookup(uuid,text,timestamptz,integer) to service_role;
notify pgrst,'reload schema';
commit;
