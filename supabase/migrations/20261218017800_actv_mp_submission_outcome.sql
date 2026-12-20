begin;

-- Preserve the initial provider POST outcome separately from later lookup results.
-- This evidence cannot transition the attempt or authorize another payment.
alter table actv_payments.mercadopago_attempts
  add column submission_observed_at timestamptz,
  add column submission_outcome text check(submission_outcome in
    ('payment_received','card_input_rejected','provider_response_error','transport_error','invalid_response','unclassified_failure')),
  add column submission_http_status integer check(submission_http_status between 100 and 599),
  add column submission_provider_error text check(submission_provider_error ~
    '^(bad_request|forbidden|unauthorized|not_found|invalid_[a-z_]{1,24}|internal_server_error|timeout|transport_error)$'),
  add column submission_cause_codes text[] check(cardinality(submission_cause_codes)<=5);

create function public.actv_note_mp_submission_outcome(p_attempt_id uuid,p_live_mode boolean,
  p_outcome text,p_http_status integer,p_provider_error text,p_cause_codes text[])
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_live_mode is null or p_outcome is null or p_outcome not in
    ('payment_received','card_input_rejected','provider_response_error','transport_error','invalid_response','unclassified_failure')
    or (p_http_status is not null and p_http_status not between 100 and 599)
    or (p_provider_error is not null and p_provider_error !~
      '^(bad_request|forbidden|unauthorized|not_found|invalid_[a-z_]{1,24}|internal_server_error|timeout|transport_error)$')
    or p_cause_codes is null or cardinality(p_cause_codes)>5
    or exists(select 1 from unnest(p_cause_codes) code where code is null or code !~ '^[0-9]{1,10}$')
    or (p_outcome='payment_received' and (p_http_status is null or p_http_status not between 200 and 299))
    or (p_outcome='card_input_rejected' and p_http_status is distinct from 400)
    or (p_outcome='transport_error' and p_http_status is not null) then
    raise exception 'Diagnostico de envio incompatible' using errcode='22023';
  end if;
  update actv_payments.mercadopago_attempts a set
    submission_observed_at=clock_timestamp(),submission_outcome=p_outcome,
    submission_http_status=p_http_status,submission_provider_error=p_provider_error,
    submission_cause_codes=p_cause_codes
  from actv_payments.orders o where a.id=p_attempt_id and a.order_id=o.id
    and o.mercadopago_direct and o.live_mode=p_live_mode and a.submission_observed_at is null;
  return found;
end $$;

revoke all on function public.actv_note_mp_submission_outcome(uuid,boolean,text,integer,text,text[]) from public,anon,authenticated;
grant execute on function public.actv_note_mp_submission_outcome(uuid,boolean,text,integer,text,text[]) to service_role;

create or replace function public.actv_admin_mp_reconciliation(p_operator uuid,p_live_mode boolean,p_order uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not actv_payments.is_manager(p_operator) then raise exception 'No autorizado' using errcode='42501'; end if;
  select jsonb_agg(to_jsonb(detail) order by detail.created_at desc) into result
  from (
    select a.id,a.payment_id,a.created_at,a.last_lookup_error,a.retry_after,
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
    where o.id=p_order and o.live_mode=p_live_mode and o.mercadopago_direct
      and (a.last_lookup_error is not null or (a.submission_outcome is not null
        and a.submission_outcome<>'payment_received' and a.state in ('processing','rejected')) or (
        o.mercadopago_payment_id is not null and a.payment_id<>o.mercadopago_payment_id
        and a.state in ('captured','reversed')))
    order by a.created_at desc
    limit 20
  ) detail;
  return coalesce(result,'[]'::jsonb);
end $$;

notify pgrst,'reload schema';
commit;
