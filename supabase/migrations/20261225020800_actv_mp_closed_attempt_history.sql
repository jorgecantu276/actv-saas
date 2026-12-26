begin;
-- Manager order detail only. Leave the active queue and ledger unchanged.
create or replace function public.actv_admin_mp_reconciliation(p_operator uuid,p_live_mode boolean,p_order uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not actv_payments.is_manager(p_operator) then raise exception 'No autorizado' using errcode='42501'; end if;
  select jsonb_agg(to_jsonb(detail) order by detail.historical_only,detail.created_at desc,detail.id desc) into result
  from (
    select (not o.live_mode and o.state='closed' and a.state='rejected' and a.payment_id is not null and (r.attempt_id is null or r.resolved_at is not null)) as historical_only,
      a.id,a.payment_id,a.created_at,a.last_lookup_error,a.retry_after,a.state,
      o.expires_at<=now() as expired,
      (r.attempt_id is not null and r.resolved_at is null) as resolution_pending,
      (a.payment_id is not null and a.payment_id=o.mercadopago_payment_id and a.fee_observed is distinct from o.application_fee_amount) as fee_attention,
      a.submission_observed_at,a.submission_outcome,a.submission_http_status,
      a.submission_provider_error,a.submission_cause_codes,
      (a.payment_id is distinct from o.mercadopago_payment_id and o.mercadopago_payment_id is not null
        and a.payment_id is not null and a.state in ('captured','reversed')) as additional_charge,
      (not o.live_mode and a.payment_id<>o.mercadopago_payment_id and coalesce(d.status,'requested')<>'succeeded'
        and (a.state='captured' or d.id is not null)
        and exists(select 1 from public.inscripciones i join actv_payments.items x on x.id=i.actv_order_item_id
          where x.order_id=o.id)) as duplicate_refundable,
      o.amount as duplicate_amount,d.status as duplicate_refund_status,d.provider_refund_id as duplicate_refund_id
    from actv_payments.mercadopago_attempts a join actv_payments.orders o on o.id=a.order_id
    left join actv_payments.mp_duplicate_refunds d on d.attempt_id=a.id
    left join actv_payments.mp_expired_attempt_resolution r on r.attempt_id=a.id
    where o.id=p_order and o.live_mode=p_live_mode and o.mercadopago_direct
      and (a.last_lookup_error is not null or (a.submission_outcome is not null
        and a.submission_outcome<>'payment_received' and a.state in ('processing','rejected')) or (
        o.mercadopago_payment_id is not null and a.payment_id<>o.mercadopago_payment_id
        and a.state in ('captured','reversed')) or (not o.live_mode and (
        (not o.live_mode and o.state='closed' and a.state='rejected' and a.payment_id is not null and (r.attempt_id is null or r.resolved_at is not null)) or
        (r.attempt_id is not null and r.resolved_at is null) or
        (o.state='pending' and o.expires_at<=now() and a.state in ('processing','action_required','rejected')) or
        (a.payment_id is not null and a.payment_id=o.mercadopago_payment_id and a.fee_observed is distinct from o.application_fee_amount))))
    order by (not o.live_mode and o.state='closed' and a.state='rejected' and a.payment_id is not null and (r.attempt_id is null or r.resolved_at is not null)),a.created_at desc,a.id desc limit 20
  ) detail;
  return coalesce(result,'[]'::jsonb);
end $$;
create or replace function public.actv_begin_mp_expired_attempt_resolution(p_operator uuid,p_order uuid,p_attempt uuid,p_reason text)
returns boolean language plpgsql security definer set search_path='' as $$
declare o actv_payments.orders; a actv_payments.mercadopago_attempts;
begin
  perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
  if not actv_payments.is_manager(p_operator) then raise insufficient_privilege; end if;
  if length(trim(coalesce(p_reason,''))) not between 3 and 500 then raise check_violation; end if;
  select * into o from actv_payments.orders where id=p_order and not live_mode and mercadopago_direct for update;
  if not found then return false; end if;
  select * into a from actv_payments.mercadopago_attempts where id=p_attempt and order_id=o.id for update;
  if not found then return false; end if;
  if exists(select from actv_payments.mp_expired_attempt_resolution r where r.attempt_id=a.id
    and r.order_id=o.id and r.payment_id=a.payment_id and r.resolved_at is not null) then return true; end if;
  -- A new decision must never be started against a terminal rejection.
  -- Retain the existing recovery path if an authorized request was interrupted.
  if o.state='closed' and a.state='rejected' and not exists(
    select from actv_payments.mp_expired_attempt_resolution r where r.attempt_id=a.id
      and r.order_id=o.id and r.payment_id=a.payment_id) then return false; end if;
  if o.state not in ('pending','closed') or o.expires_at>now() or a.payment_id is null
    or a.state not in ('processing','action_required','rejected') or a.notice_payment_id is not null
    or o.mercadopago_payment_id is not null
    or exists(select from actv_payments.captures c where c.order_id=o.id)
    or exists(select from actv_payments.items i join public.inscripciones r on r.actv_order_item_id=i.id where i.order_id=o.id)
    then return false; end if;
  insert into actv_payments.mp_expired_attempt_resolution(attempt_id,order_id,payment_id,operator_id,reason)
    values(a.id,o.id,a.payment_id,p_operator,trim(p_reason)) on conflict(attempt_id) do nothing;
  return exists(select from actv_payments.mp_expired_attempt_resolution r where r.attempt_id=a.id
    and r.order_id=o.id and r.payment_id=a.payment_id);
end $$;

notify pgrst,'reload schema';
commit;
