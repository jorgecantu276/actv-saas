begin;

-- Preserve the monotonic notice sequence. A gap in verified foreign notices
-- is not proof that an earlier notice did not belong to this attempt.
alter table actv_payments.mercadopago_attempts add column foreign_notice_verified_through bigint not null default 0
  check(foreign_notice_verified_through between 0 and notice_version);

create or replace function actv_payments.mp_attempt_unsubmitted(a actv_payments.mercadopago_attempts)
returns boolean language sql immutable set search_path='' as $$
  select a.dispatch_prepared and a.dispatch_claimed_at is null and a.state='processing'
    and a.payment_id is null and a.notice_payment_id is null
    and a.foreign_notice_verified_through=a.notice_version and a.submission_observed_at is null
$$;

-- Older workers may still call the original RPC with weaker proof. They may
-- not consume notices on a preparation recorded by the new dispatch contract.
create or replace function public.actv_mp_discard_foreign_notice(p_attempt_id uuid,p_payment_id text,p_notice_version bigint)
returns void language sql security definer set search_path='' as $$
  update actv_payments.mercadopago_attempts set notice_payment_id=null,checked_at=null
    where id=p_attempt_id and payment_id is null and notice_payment_id=p_payment_id and notice_version=p_notice_version
      and not(dispatch_prepared and dispatch_claimed_at is null)
$$;

create function public.actv_mp_confirm_foreign_notice(p_attempt_id uuid,p_payment_id text,p_notice_version bigint)
returns boolean language sql security definer set search_path='' as $$
  with verified as (
    update actv_payments.mercadopago_attempts a set notice_payment_id=null,checked_at=null,retry_after=null,
      lookup_failures=0,last_lookup_error=null,
      foreign_notice_verified_through=case when a.foreign_notice_verified_through=p_notice_version-1
        then p_notice_version else a.foreign_notice_verified_through end,
      challenge_url=case when a.dispatch_prepared and a.dispatch_claimed_at is null then null else a.challenge_url end,
      challenge_request=case when a.dispatch_prepared and a.dispatch_claimed_at is null then null else a.challenge_request end
    from actv_payments.orders o where a.id=p_attempt_id and o.id=a.order_id and not o.live_mode and o.mercadopago_direct
      and a.payment_id is null and a.notice_payment_id=p_payment_id and a.notice_version=p_notice_version
    returning a.id
  ) select exists(select 1 from verified)
$$;

-- An operator can submit an original provider reference obtained from the
-- seller. Only the Edge handler's fresh full binding proof may queue it.
create table actv_payments.mp_reference_recovery (
  attempt_id uuid primary key references actv_payments.mercadopago_attempts(id),
  order_id uuid not null references actv_payments.orders(id),
  payment_id text not null unique check(payment_id ~ '^[1-9][0-9]{0,18}$'),
  operator_id uuid not null,
  reason text not null check(char_length(btrim(reason)) between 3 and 500),
  queued_at timestamptz not null default clock_timestamp(),
  notice_version bigint not null check(notice_version>0)
);
alter table actv_payments.mp_reference_recovery enable row level security;
revoke all on actv_payments.mp_reference_recovery from public,anon,authenticated,service_role;

create or replace function public.actv_read_mp_attempt_for_review(p_operator uuid,p_order uuid,p_attempt uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
  if not actv_payments.is_manager(p_operator) then raise insufficient_privilege; end if;
  select jsonb_build_object('order_id',o.id,'id',a.id,'collector',o.mercadopago_collector_id,
    'amount',o.amount,'expected_fee',o.application_fee_amount,'created_at',a.created_at,'expires_at',o.expires_at,
    'order_state',o.state,'state',a.state,'payment_id',a.payment_id,'notice_payment_id',a.notice_payment_id,
    'notice_version',a.notice_version,'reference_recovery_payment_id',q.payment_id,
    'has_capture',exists(select from actv_payments.captures c where c.order_id=o.id),
    'resolution_requested',r.attempt_id is not null,'resolution_status',r.provider_status)
    into v_result from actv_payments.orders o join actv_payments.mercadopago_attempts a on a.order_id=o.id
    left join actv_payments.mp_expired_attempt_resolution r on r.attempt_id=a.id
    left join actv_payments.mp_reference_recovery q on q.attempt_id=a.id
    where o.id=p_order and a.id=p_attempt and not o.live_mode and o.channel='online' and o.mercadopago_direct;
  return v_result;
end $$;

create function public.actv_queue_mp_verified_reference(p_operator uuid,p_order uuid,p_attempt uuid,
  p_payment text,p_notice_version bigint,p_reason text) returns boolean
language plpgsql security definer set search_path='' as $$
declare o actv_payments.orders; a actv_payments.mercadopago_attempts; recovered actv_payments.mp_reference_recovery;
begin
  perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
  if not actv_payments.is_manager(p_operator) then raise insufficient_privilege; end if;
  if p_payment is null or p_payment !~ '^[1-9][0-9]{0,18}$' or p_notice_version is null
    or p_notice_version<0 or p_reason is null or char_length(btrim(p_reason)) not between 3 and 500 then return false; end if;
  select * into o from actv_payments.orders where id=p_order and not live_mode and mercadopago_direct and channel='online' for update;
  if not found then return false; end if;
  select * into a from actv_payments.mercadopago_attempts where id=p_attempt and order_id=o.id for update;
  if not found then return false; end if;
  select * into recovered from actv_payments.mp_reference_recovery where attempt_id=a.id;
  if found then
    if recovered.payment_id<>p_payment then return false; end if;
    if a.payment_id=p_payment or a.notice_payment_id=p_payment then return true; end if;
  end if;
  if a.payment_id is not null or a.notice_payment_id is not null or a.notice_version<>p_notice_version
    or a.state not in ('processing','action_required') then return false; end if;
  if recovered.attempt_id is null then
    insert into actv_payments.mp_reference_recovery(attempt_id,order_id,payment_id,operator_id,reason,notice_version)
      values(a.id,o.id,p_payment,p_operator,btrim(p_reason),a.notice_version+1) on conflict do nothing;
    if not found then return false; end if;
  end if;
  update actv_payments.mercadopago_attempts set notice_payment_id=p_payment,notice_version=notice_version+1,checked_at=null
    where id=a.id;
  return true;
end $$;

revoke all on function public.actv_mp_confirm_foreign_notice(uuid,text,bigint),
  public.actv_queue_mp_verified_reference(uuid,uuid,uuid,text,bigint,text) from public,anon,authenticated;
grant execute on function public.actv_mp_confirm_foreign_notice(uuid,text,bigint),
  public.actv_queue_mp_verified_reference(uuid,uuid,uuid,text,bigint,text) to service_role;
notify pgrst,'reload schema';
commit;
