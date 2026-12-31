begin;

-- Existing attempts and older callers have no pre-dispatch evidence.
-- Only the new preparation RPC may establish it, in the same transaction
-- that allocates the original attempt. A claimed dispatch is never retried.
alter table actv_payments.mercadopago_attempts
  add column dispatch_prepared boolean not null default false,
  add column dispatch_claimed_at timestamptz,
  add constraint actv_mp_dispatch_claim_prepared check(dispatch_claimed_at is null or dispatch_prepared);

create function actv_payments.mp_attempt_unsubmitted(a actv_payments.mercadopago_attempts)
returns boolean language sql immutable set search_path='' as $$
  select a.dispatch_prepared and a.dispatch_claimed_at is null and a.state='processing'
    and a.payment_id is null and a.notice_payment_id is null and a.notice_version=0
    and a.submission_observed_at is null
$$;
revoke all on function actv_payments.mp_attempt_unsubmitted(actv_payments.mercadopago_attempts) from public,anon,authenticated,service_role;

-- During mixed-version delivery the legacy writer may still allocate an
-- attempt. It must also wait for any earlier notice on the same order.
create or replace function public.actv_begin_mp_direct(p_order_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_order actv_payments.orders; v_attempt actv_payments.mercadopago_attempts;
begin
  select * into strict v_order from actv_payments.orders where id=p_order_id for update;
  perform from public.eventos where id=v_order.event_id for share;
  if not v_order.mercadopago_direct then raise exception 'Pedido incompatible' using errcode='23514'; end if;
  perform 1 from actv_payments.mercadopago_attempts where order_id=p_order_id order by id for update;
  select * into v_attempt from actv_payments.mercadopago_attempts
    where order_id=p_order_id and (state in ('processing','action_required') or notice_payment_id is not null)
    order by created_at desc,id desc limit 1;
  if found then return to_jsonb(v_attempt) || jsonb_build_object('send',false); end if;
  if v_order.state<>'pending' or v_order.expires_at<=clock_timestamp() then
    raise exception 'Reserva vencida' using errcode='23514'; end if;
  if exists(select from actv_payments.event_lifecycle where event_id=v_order.event_id and sales_paused) then
    raise exception 'Las ventas de esta carrera están pausadas' using errcode='23514'; end if;
  perform 1 from actv_payments.sales_control where singleton and not paused for share;
  if not found then raise exception 'Ventas pausadas' using errcode='23514'; end if;
  if v_order.expires_at<=clock_timestamp() then raise exception 'Reserva vencida' using errcode='23514'; end if;
  insert into actv_payments.mercadopago_attempts(order_id,checked_at) values(p_order_id,now()) returning * into v_attempt;
  return to_jsonb(v_attempt) || jsonb_build_object('send',true);
end $$;

create function public.actv_prepare_mp_direct(p_order_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_result jsonb; v_attempt actv_payments.mercadopago_attempts;
begin
  v_result:=public.actv_begin_mp_direct(p_order_id);
  if (v_result->>'send')::boolean then
    update actv_payments.mercadopago_attempts set dispatch_prepared=true
      where id=(v_result->>'id')::uuid returning * into strict v_attempt;
  else
    select * into strict v_attempt from actv_payments.mercadopago_attempts
      where id=(v_result->>'id')::uuid for update;
  end if;
  return to_jsonb(v_attempt) || jsonb_build_object('send',actv_payments.mp_attempt_unsubmitted(v_attempt)
    and not exists(select from actv_payments.mercadopago_attempts where order_id=p_order_id and notice_payment_id is not null));
end $$;

create function public.actv_claim_mp_dispatch(p_order_id uuid,p_attempt_id uuid,p_live_mode boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare o actv_payments.orders; a actv_payments.mercadopago_attempts;
begin
  select * into o from actv_payments.orders where id=p_order_id for update;
  if not found or p_live_mode is distinct from false or o.live_mode or not o.mercadopago_direct
    or o.state<>'pending' or o.expires_at<=clock_timestamp() then return false; end if;
  perform from public.eventos where id=o.event_id for share;
  if exists(select from actv_payments.event_lifecycle where event_id=o.event_id and sales_paused) then return false; end if;
  perform 1 from actv_payments.sales_control where singleton and not paused for share;
  if not found then return false; end if;
  perform 1 from actv_payments.mercadopago_attempts where order_id=o.id order by id for update;
  select * into a from actv_payments.mercadopago_attempts where id=p_attempt_id and order_id=o.id for update;
  if not found or o.expires_at<=clock_timestamp() or not actv_payments.mp_attempt_unsubmitted(a)
    or exists(select from actv_payments.mercadopago_attempts where order_id=o.id and notice_payment_id is not null) then return false; end if;
  update actv_payments.mercadopago_attempts set dispatch_claimed_at=clock_timestamp(),checked_at=clock_timestamp()
    where id=a.id;
  return true;
end $$;

-- Unclaimed preparations can reuse their original attempt instead of creating
-- an unmatched provider lookup. Notices always override this exclusion.
create or replace function public.actv_claim_mp_direct(p_order_id uuid,p_live_mode boolean) returns jsonb
language sql security definer set search_path='' as $$
  with due as (
    select a.id from actv_payments.mercadopago_attempts a join actv_payments.orders o on o.id=a.order_id
    where o.live_mode=p_live_mode and (p_order_id is null or o.id=p_order_id)
      and (a.state in ('processing','action_required') or a.notice_payment_id is not null)
      and not actv_payments.mp_attempt_unsubmitted(a)
      and (a.checked_at is null or a.checked_at<now()-interval '15 seconds')
      and (a.checked_at is null or a.retry_after is null or a.retry_after<=now())
    order by a.checked_at nulls first,a.created_at limit 1 for update of a skip locked
  ), claimed as (
    update actv_payments.mercadopago_attempts a set checked_at=now() from due where a.id=due.id returning a.*
  ) select to_jsonb(claimed) || jsonb_build_object('order',actv_payments.mp_direct_order(order_id)) from claimed
$$;

create or replace function public.actv_mp_attempt_state(p_order_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('state',a.state,'challenge_url',a.challenge_url,'challenge_request',a.challenge_request,
    'dispatch_available',actv_payments.mp_attempt_unsubmitted(a),
    'notice_pending',exists(select from actv_payments.mercadopago_attempts n where n.order_id=p_order_id and n.notice_payment_id is not null))
  from actv_payments.mercadopago_attempts a where order_id=p_order_id order by created_at desc,id desc limit 1
$$;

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
      and (a.state<>'rejected' or a.notice_payment_id is not null) and not actv_payments.mp_attempt_unsubmitted(a));
  if found then
    update actv_payments.mercadopago_attempts a set state='rejected',checked_at=clock_timestamp(),retry_after=null,last_lookup_error=null
      where a.order_id=p_order_id and actv_payments.mp_attempt_unsubmitted(a);
  end if;
  return actv_payments.mp_direct_order(p_order_id);
end $$;

create or replace function public.actv_close_expired_mp_orders(p_limit integer) returns integer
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
        and (a.state<>'rejected' or a.notice_payment_id is not null) and not actv_payments.mp_attempt_unsubmitted(a))
    order by o.expires_at,o.id limit p_limit for update of o skip locked
  loop
    if public.actv_close_mp_direct(v_order)->>'state'='closed' then v_closed:=v_closed+1; end if;
  end loop;
  return v_closed;
end $$;

revoke all on function public.actv_prepare_mp_direct(uuid),public.actv_claim_mp_dispatch(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.actv_prepare_mp_direct(uuid),public.actv_claim_mp_dispatch(uuid,uuid,boolean) to service_role;
notify pgrst,'reload schema';
commit;
