begin;

alter table actv_payments.orders add column mercadopago_direct boolean not null default false,
  add constraint actv_mp_direct_flow check(not mercadopago_direct or
    (payment_provider='mercadopago' and mercadopago_preference_id is null and mercadopago_claim_id is null));

alter table actv_payments.orders drop constraint actv_order_mercadopago_fields,
  add constraint actv_order_mercadopago_fields check (
    (payment_provider='mercadopago')=(mercadopago_collector_id is not null)
    and (mercadopago_preference_id is null or (
      mercadopago_preference_id ~ '^[1-9][0-9]{0,19}-[A-Za-z0-9_-]{1,150}$'
      and split_part(mercadopago_preference_id,'-',1)=mercadopago_collector_id
      and mercadopago_claim_id is not null))
    and (mercadopago_claim_id is null or payment_provider='mercadopago')
    and (mercadopago_payment_id is null or (
      mercadopago_payment_id ~ '^[1-9][0-9]{0,19}$' and (mercadopago_preference_id is not null or mercadopago_direct)))
    and mercadopago_refunded between 0 and amount
    and ((mercadopago_refunded=0 and not mercadopago_disputed) or mercadopago_payment_id is not null)
  );

create table actv_payments.mercadopago_attempts (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references actv_payments.orders,
  payment_id text unique check(payment_id ~ '^[1-9][0-9]{0,18}$'),
  state text not null default 'processing' check(state in ('processing','action_required','rejected','captured','reversed')),
  created_at timestamptz not null default now(),
  checked_at timestamptz,
  notice_payment_id text check(notice_payment_id ~ '^[1-9][0-9]{0,18}$'),
  notice_version bigint not null default 0,
  challenge_url text check(length(challenge_url)<=2048),
  challenge_request text check(length(challenge_request)<=8000),
  fee_observed bigint check(fee_observed>=0)
);
create unique index actv_mp_active_attempt on actv_payments.mercadopago_attempts(order_id)
  where state in ('processing','action_required');
create index actv_mp_due_attempt on actv_payments.mercadopago_attempts(checked_at,created_at)
  where state in ('processing','action_required') or notice_payment_id is not null;
revoke all on actv_payments.mercadopago_attempts from public,anon,authenticated;

create function actv_payments.mp_direct_order(p_order uuid) returns jsonb
language sql stable set search_path='' as $$
  select actv_payments.order_json(id) || jsonb_build_object('mercadopago_direct',mercadopago_direct)
  from actv_payments.orders where id=p_order and mercadopago_direct
$$;

create function public.actv_reserve_mp_direct(p_event_id uuid,p_request_id uuid,p_items jsonb,p_buyer_email text,
  p_collector_id text,p_live_mode boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_order actv_payments.orders; v_id uuid;
begin
  v_id:=(public.actv_create_mercadopago_order(p_event_id,p_request_id,p_items,p_buyer_email,p_live_mode)->>'order_id')::uuid;
  select * into strict v_order from actv_payments.orders where id=v_id for update;
  if v_order.mercadopago_collector_id is distinct from p_collector_id or v_order.mercadopago_preference_id is not null
    or v_order.mercadopago_claim_id is not null then
    raise exception 'Vendedor o flujo incompatible' using errcode='23514'; end if;
  update actv_payments.orders set mercadopago_direct=true where id=v_id and not mercadopago_direct;
  return actv_payments.mp_direct_order(v_id);
end $$;

create function public.actv_recover_mp_direct(p_request_id uuid,p_event_id uuid,p_live_mode boolean) returns jsonb
language sql stable security definer set search_path='' as $$
  select actv_payments.mp_direct_order(id) from actv_payments.orders
  where request_id=p_request_id and event_id=p_event_id and live_mode=p_live_mode and mercadopago_direct
$$;

create function public.actv_mp_direct_available(p_event_id uuid,p_collector_id text,p_live_mode boolean) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from actv_payments.events e join actv_payments.mercadopago_accounts a
    on a.organizer_id=e.organizer_id and a.live_mode=e.live_mode
    where e.event_id=p_event_id and e.live_mode=p_live_mode and e.mercadopago_enabled
      and a.ready and a.collector_id=p_collector_id)
$$;

create function public.actv_mp_direct_status(p_order_id uuid,p_status_token uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select actv_payments.mp_direct_order(id) from actv_payments.orders
  where id=p_order_id and status_token=p_status_token and mercadopago_direct
$$;

create function public.actv_begin_mp_direct(p_order_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_order actv_payments.orders; v_attempt actv_payments.mercadopago_attempts;
begin
  select * into strict v_order from actv_payments.orders where id=p_order_id for update;
  if not v_order.mercadopago_direct then raise exception 'Pedido incompatible' using errcode='23514'; end if;
  select * into v_attempt from actv_payments.mercadopago_attempts
    where order_id=p_order_id and state in ('processing','action_required');
  if found then return to_jsonb(v_attempt) || jsonb_build_object('send',false); end if;
  if v_order.state<>'pending' or v_order.expires_at<=clock_timestamp() then
    raise exception 'Reserva vencida' using errcode='23514'; end if;
  perform 1 from actv_payments.sales_control where singleton and not paused for share;
  if not found then raise exception 'Ventas pausadas' using errcode='23514'; end if;
  insert into actv_payments.mercadopago_attempts(order_id,checked_at) values(p_order_id,now()) returning * into v_attempt;
  return to_jsonb(v_attempt) || jsonb_build_object('send',true);
end $$;

create function public.actv_claim_mp_direct(p_order_id uuid,p_live_mode boolean) returns jsonb
language sql security definer set search_path='' as $$
  with due as (
    select a.id from actv_payments.mercadopago_attempts a join actv_payments.orders o on o.id=a.order_id
    where o.live_mode=p_live_mode and (p_order_id is null or o.id=p_order_id)
      and (a.state in ('processing','action_required') or a.notice_payment_id is not null)
      and (a.checked_at is null or a.checked_at<now()-interval '8 seconds')
    order by a.checked_at nulls first,a.created_at limit 1 for update of a skip locked
  ), claimed as (
    update actv_payments.mercadopago_attempts a set checked_at=now() from due where a.id=due.id returning a.*
  ) select to_jsonb(claimed) || jsonb_build_object('order',actv_payments.mp_direct_order(order_id)) from claimed
$$;

create function public.actv_record_mp_direct_notice(p_attempt_id uuid,p_payment_id text,p_live_mode boolean,
  p_challenge_url text default null,p_challenge_request text default null) returns boolean
language sql security definer set search_path='' as $$
  with queued as (
    update actv_payments.mercadopago_attempts a set notice_payment_id=p_payment_id,
      notice_version=notice_version+1,checked_at=null,
      challenge_url=coalesce(p_challenge_url,a.challenge_url),
      challenge_request=coalesce(p_challenge_request,a.challenge_request)
    from actv_payments.orders o where a.id=p_attempt_id and o.id=a.order_id and o.live_mode=p_live_mode
      and (a.payment_id is null or a.payment_id=p_payment_id) returning a.id
  ) select exists(select 1 from queued)
$$;

create function public.actv_apply_mp_direct(p_attempt_id uuid,p_payment_id text,p_state text,
  p_refunded bigint,p_fee bigint,p_notice_version bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_order actv_payments.orders; v_attempt actv_payments.mercadopago_attempts;
begin
  select * into strict v_order from actv_payments.orders where id=(select order_id from actv_payments.mercadopago_attempts
    where id=p_attempt_id) for update;
  select * into strict v_attempt from actv_payments.mercadopago_attempts where id=p_attempt_id for update;
  if not v_order.mercadopago_direct or p_payment_id is null or p_state is null
    or p_state not in ('processing','action_required','rejected','captured','reversed','disputed')
    or (v_attempt.payment_id is not null and v_attempt.payment_id<>p_payment_id)
    or p_refunded is null or p_refunded<0 or p_refunded>v_order.amount then
    raise exception 'Pago incompatible' using errcode='23514'; end if;
  if v_attempt.state in ('rejected','captured','reversed') and p_state in ('processing','action_required','rejected') then
    update actv_payments.mercadopago_attempts set notice_payment_id=null
      where id=p_attempt_id and notice_version=p_notice_version;
    return actv_payments.mp_direct_order(v_order.id); end if;
  update actv_payments.mercadopago_attempts set payment_id=p_payment_id,
    state=case when state='reversed' or p_state in ('reversed','disputed') then 'reversed' else p_state end,
    fee_observed=coalesce(p_fee,fee_observed),
    challenge_url=case when p_state not in ('processing','action_required') then null else challenge_url end,
    challenge_request=case when p_state not in ('processing','action_required') then null else challenge_request end,
    notice_payment_id=case when notice_version=p_notice_version then null else notice_payment_id end
    where id=p_attempt_id;
  if p_state in ('captured','reversed','disputed') then
    if v_order.mercadopago_payment_id is not null and v_order.mercadopago_payment_id<>p_payment_id then
      -- Retain the additional capture on its attempt for reconciliation. Never issue again.
      return actv_payments.mp_direct_order(v_order.id);
    end if;
    if p_refunded>v_order.mercadopago_refunded then
      insert into actv_payments.mercadopago_refund_movements(order_id,amount,cumulative_amount)
        values(v_order.id,p_refunded-v_order.mercadopago_refunded,p_refunded);
    end if;
    update actv_payments.orders set mercadopago_payment_id=p_payment_id,
      mercadopago_refunded=greatest(mercadopago_refunded,p_refunded),
      mercadopago_disputed=mercadopago_disputed or p_state='disputed' where id=v_order.id;
    insert into actv_payments.captures(order_id,live_mode,provider_payment_id,amount,currency)
      values(v_order.id,v_order.live_mode,p_payment_id,v_order.amount,v_order.currency) on conflict(order_id) do nothing;
    if p_state in ('reversed','disputed') then
      perform actv_payments.refresh_eligibility(v_order.id);
    else
      perform actv_payments.issue(v_order.id);
    end if;
  end if;
  return actv_payments.mp_direct_order(v_order.id);
end $$;

create function public.actv_mp_attempt_state(p_order_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('state',state,'challenge_url',challenge_url,'challenge_request',challenge_request)
  from actv_payments.mercadopago_attempts where order_id=p_order_id order by created_at desc,id desc limit 1
$$;

create function public.actv_close_mp_direct(p_order_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform 1 from actv_payments.orders where id=p_order_id and mercadopago_direct for update;
  update actv_payments.orders o set state='closed' where o.id=p_order_id and o.mercadopago_direct and o.state='pending'
    and not exists(select 1 from actv_payments.mercadopago_attempts a where a.order_id=o.id and a.state<>'rejected');
  return actv_payments.mp_direct_order(p_order_id);
end $$;

revoke all on function public.actv_reserve_mp_direct(uuid,uuid,jsonb,text,text,boolean),
  public.actv_recover_mp_direct(uuid,uuid,boolean),public.actv_mp_direct_available(uuid,text,boolean),
  public.actv_mp_direct_status(uuid,uuid),public.actv_begin_mp_direct(uuid),
  public.actv_claim_mp_direct(uuid,boolean),public.actv_record_mp_direct_notice(uuid,text,boolean,text,text),
  public.actv_apply_mp_direct(uuid,text,text,bigint,bigint,bigint),public.actv_mp_attempt_state(uuid),public.actv_close_mp_direct(uuid)
  from public,anon,authenticated;
grant execute on function public.actv_reserve_mp_direct(uuid,uuid,jsonb,text,text,boolean),
  public.actv_recover_mp_direct(uuid,uuid,boolean),public.actv_mp_direct_available(uuid,text,boolean),
  public.actv_mp_direct_status(uuid,uuid),public.actv_begin_mp_direct(uuid),
  public.actv_claim_mp_direct(uuid,boolean),public.actv_record_mp_direct_notice(uuid,text,boolean,text,text),
  public.actv_apply_mp_direct(uuid,text,text,bigint,bigint,bigint),public.actv_mp_attempt_state(uuid),public.actv_close_mp_direct(uuid)
  to service_role;

commit;
