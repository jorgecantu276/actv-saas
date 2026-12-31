begin;
-- A durable, provider-documented validation failure can be closed after
-- a current authenticated seller lookup and a named manager's decision.
create table actv_payments.mp_payer_rejection_resolution (
  attempt_id uuid primary key references actv_payments.mercadopago_attempts(id),
  operator_id uuid not null,
  reason text not null check(length(reason) between 3 and 500),
  resolved_at timestamptz not null default clock_timestamp()
);
alter table actv_payments.mp_payer_rejection_resolution enable row level security;
revoke all on actv_payments.mp_payer_rejection_resolution from public,anon,authenticated,service_role;

create function public.actv_read_mp_payer_rejection(p_operator uuid,p_order uuid,p_attempt uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('collector',o.mercadopago_collector_id,'attempt_id',a.id)
  from actv_payments.orders o join actv_payments.mercadopago_attempts a on a.order_id=o.id
  where actv_payments.is_manager(p_operator) and o.id=p_order and a.id=p_attempt
    and not o.live_mode and o.mercadopago_direct and o.state='pending'
    and a.state='processing' and a.payment_id is null and a.notice_payment_id is null and a.notice_version=0
    and a.submission_outcome='provider_response_error' and a.submission_http_status=400
    and a.submission_provider_error='bad_request' and a.submission_cause_codes=array['4050']::text[]
    and not exists(select 1 from actv_payments.captures c where c.order_id=o.id)
$$;

create function public.actv_resolve_mp_payer_rejection(p_operator uuid,p_order uuid,p_attempt uuid,p_reason text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not actv_payments.is_manager(p_operator) then raise insufficient_privilege; end if;
  if length(trim(coalesce(p_reason,''))) not between 3 and 500 then raise check_violation; end if;
  perform 1 from actv_payments.orders where id=p_order for update;
  if public.actv_read_mp_payer_rejection(p_operator,p_order,p_attempt) is null then return false; end if;
  if not public.actv_reject_mp_submission(p_attempt,false) then return false; end if;
  perform public.actv_close_mp_direct(p_order);
  if exists(select 1 from actv_payments.orders where id=p_order and state='closed') then
    insert into actv_payments.mp_payer_rejection_resolution(attempt_id,operator_id,reason)
      values(p_attempt,p_operator,trim(p_reason));
    return true;
  end if;
  raise check_violation;
end $$;
revoke all on function public.actv_read_mp_payer_rejection(uuid,uuid,uuid),
 public.actv_resolve_mp_payer_rejection(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.actv_read_mp_payer_rejection(uuid,uuid,uuid),
 public.actv_resolve_mp_payer_rejection(uuid,uuid,uuid,text) to service_role;

notify pgrst,'reload schema';
commit;
