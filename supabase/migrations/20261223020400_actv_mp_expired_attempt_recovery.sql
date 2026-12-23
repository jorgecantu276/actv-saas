begin;

-- Preserve all original attempts and make expired reservation cleanup safe
-- even when a provider notice or capture is arriving at the same time.
create or replace function public.actv_close_mp_direct(p_order_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform 1 from actv_payments.orders where id=p_order_id and mercadopago_direct for update;
  perform 1 from actv_payments.mercadopago_attempts where order_id=p_order_id order by id for update;
  update actv_payments.orders o set state='closed'
  where o.id=p_order_id and o.mercadopago_direct and o.state='pending'
    and o.mercadopago_payment_id is null
    and not exists(select from actv_payments.captures c where c.order_id=o.id)
    and not exists(select from actv_payments.items i join public.inscripciones r on r.actv_order_item_id=i.id where i.order_id=o.id)
    and not exists(select from actv_payments.mercadopago_attempts a where a.order_id=o.id
      and (a.state<>'rejected' or a.notice_payment_id is not null));
  return actv_payments.mp_direct_order(p_order_id);
end $$;

create function public.actv_close_expired_mp_orders(p_limit integer) returns integer
language plpgsql security definer set search_path='' as $$
declare v_order uuid; v_closed integer:=0;
begin
  if p_limit is null or p_limit not between 1 and 100 then raise check_violation; end if;
  for v_order in
    select o.id from actv_payments.orders o
    where not o.live_mode and o.mercadopago_direct and o.state='pending'
      and o.expires_at<=now()-interval '5 minutes' and o.mercadopago_payment_id is null
      and not exists(select from actv_payments.captures c where c.order_id=o.id)
      and not exists(select from actv_payments.items i join public.inscripciones r on r.actv_order_item_id=i.id where i.order_id=o.id)
      and not exists(select from actv_payments.mercadopago_attempts a where a.order_id=o.id
        and (a.state<>'rejected' or a.notice_payment_id is not null))
    order by o.expires_at,o.id limit p_limit for update of o skip locked
  loop
    if public.actv_close_mp_direct(v_order)->>'state'='closed' then v_closed:=v_closed+1; end if;
  end loop;
  return v_closed;
end $$;

-- An explicit manager action is required for a bound expired payment that
-- still exists at the provider. A lost cancellation response retains the
-- original request and is recovered by a new authenticated provider read.
create table actv_payments.mp_expired_attempt_resolution (
  attempt_id uuid primary key references actv_payments.mercadopago_attempts(id),
  order_id uuid not null references actv_payments.orders(id),
  payment_id text not null check(payment_id ~ '^[1-9][0-9]{0,18}$'),
  operator_id uuid not null,
  reason text not null check(length(trim(reason)) between 3 and 500),
  requested_at timestamptz not null default clock_timestamp(),
  resolved_at timestamptz,
  resolved_by uuid,
  provider_status text check(provider_status in ('cancelled','rejected')),
  check((resolved_at is null)=(resolved_by is null) and (resolved_at is null)=(provider_status is null))
);
alter table actv_payments.mp_expired_attempt_resolution enable row level security;
revoke all on actv_payments.mp_expired_attempt_resolution from public,anon,authenticated,service_role;

create function public.actv_read_mp_attempt_for_review(p_operator uuid,p_order uuid,p_attempt uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
  if not actv_payments.is_manager(p_operator) then raise insufficient_privilege; end if;
  select jsonb_build_object('order_id',o.id,'id',a.id,'collector',o.mercadopago_collector_id,
    'amount',o.amount,'expected_fee',o.application_fee_amount,'created_at',a.created_at,'expires_at',o.expires_at,
    'order_state',o.state,'state',a.state,'payment_id',a.payment_id,'notice_payment_id',a.notice_payment_id,
    'has_capture',exists(select from actv_payments.captures c where c.order_id=o.id),
    'resolution_requested',r.attempt_id is not null,'resolution_status',r.provider_status)
    into v_result from actv_payments.orders o join actv_payments.mercadopago_attempts a on a.order_id=o.id
    left join actv_payments.mp_expired_attempt_resolution r on r.attempt_id=a.id
    where o.id=p_order and a.id=p_attempt and not o.live_mode and o.channel='online' and o.mercadopago_direct;
  return v_result;
end $$;

create function public.actv_begin_mp_expired_attempt_resolution(p_operator uuid,p_order uuid,p_attempt uuid,p_reason text)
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

create function public.actv_finish_mp_expired_attempt_resolution(p_operator uuid,p_order uuid,p_attempt uuid,p_payment text,p_status text)
returns boolean language plpgsql security definer set search_path='' as $$
declare o actv_payments.orders; a actv_payments.mercadopago_attempts;
begin
  perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
  if not actv_payments.is_manager(p_operator) then raise insufficient_privilege; end if;
  if p_status is null or p_status not in ('cancelled','rejected') then raise check_violation; end if;
  select * into o from actv_payments.orders where id=p_order and not live_mode and mercadopago_direct for update;
  if not found then return false; end if;
  select * into a from actv_payments.mercadopago_attempts where id=p_attempt and order_id=o.id for update;
  if not found or a.payment_id is distinct from p_payment then return false; end if;
  if exists(select from actv_payments.mp_expired_attempt_resolution r where r.attempt_id=a.id and r.order_id=o.id
    and r.payment_id=p_payment and r.resolved_at is not null) then return true; end if;
  if not exists(select from actv_payments.mp_expired_attempt_resolution r where r.attempt_id=a.id and r.order_id=o.id
    and r.payment_id=p_payment) or o.state not in ('pending','closed') or o.expires_at>now()
    or a.state not in ('processing','action_required','rejected') or a.notice_payment_id is not null
    or o.mercadopago_payment_id is not null
    or exists(select from actv_payments.captures c where c.order_id=o.id)
    or exists(select from actv_payments.items i join public.inscripciones r on r.actv_order_item_id=i.id where i.order_id=o.id)
    then return false; end if;
  perform public.actv_apply_mp_direct(a.id,p_payment,'rejected',0,null,a.notice_version);
  if public.actv_close_mp_direct(o.id)->>'state' is distinct from 'closed' then return false; end if;
  update actv_payments.mp_expired_attempt_resolution set resolved_at=clock_timestamp(),resolved_by=p_operator,provider_status=p_status
    where attempt_id=a.id and resolved_at is null;
  return true;
end $$;

create or replace function public.actv_read_mp_payer_rejection(p_operator uuid,p_order uuid,p_attempt uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('collector',o.mercadopago_collector_id,'attempt_id',a.id,'created_at',a.created_at)
  from actv_payments.orders o join actv_payments.mercadopago_attempts a on a.order_id=o.id
  where actv_payments.is_manager(p_operator) and o.id=p_order and a.id=p_attempt
    and not o.live_mode and o.mercadopago_direct and o.state='pending'
    and a.state='processing' and a.payment_id is null and a.notice_payment_id is null and a.notice_version=0
    and a.submission_outcome='provider_response_error' and a.submission_http_status=400
    and a.submission_provider_error='bad_request' and a.submission_cause_codes=array['4050']::text[]
    and not exists(select 1 from actv_payments.captures c where c.order_id=o.id)
$$;

create or replace function public.actv_admin_mp_reconciliation(p_operator uuid,p_live_mode boolean,p_order uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not actv_payments.is_manager(p_operator) then raise exception 'No autorizado' using errcode='42501'; end if;
  select jsonb_agg(to_jsonb(detail) order by detail.created_at desc) into result
  from (
    select a.id,a.payment_id,a.created_at,a.last_lookup_error,a.retry_after,a.state,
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
        (r.attempt_id is not null and r.resolved_at is null) or
        (o.state='pending' and o.expires_at<=now() and a.state in ('processing','action_required','rejected')) or
        (a.payment_id is not null and a.payment_id=o.mercadopago_payment_id and a.fee_observed is distinct from o.application_fee_amount))))
    order by a.created_at desc limit 20
  ) detail;
  return coalesce(result,'[]'::jsonb);
end $$;

revoke all on function public.actv_close_expired_mp_orders(integer),public.actv_read_mp_attempt_for_review(uuid,uuid,uuid),
  public.actv_begin_mp_expired_attempt_resolution(uuid,uuid,uuid,text),public.actv_finish_mp_expired_attempt_resolution(uuid,uuid,uuid,text,text)
  from public,anon,authenticated;
grant execute on function public.actv_close_expired_mp_orders(integer),public.actv_read_mp_attempt_for_review(uuid,uuid,uuid),
  public.actv_begin_mp_expired_attempt_resolution(uuid,uuid,uuid,text),public.actv_finish_mp_expired_attempt_resolution(uuid,uuid,uuid,text,text)
  to service_role;
notify pgrst,'reload schema';
commit;
