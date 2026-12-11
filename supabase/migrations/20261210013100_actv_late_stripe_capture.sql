begin;

create or replace function public.actv_confirm_stripe(
  p_order_id uuid,p_account_id text,p_live_mode boolean,p_payment_id text,p_amount bigint,p_currency text,
  p_session_id text default null,p_charge_id text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_order actv_payments.orders;
  v_capture actv_payments.captures;
begin
  select * into strict v_order from actv_payments.orders where id=p_order_id for update;
  if p_amount is distinct from v_order.amount or lower(p_currency) is distinct from v_order.currency
    or p_payment_id is null or p_charge_id is null or p_charge_id !~ '^ch_[A-Za-z0-9_]+$'
    or (v_order.stripe_elements and (p_session_id is not null or v_order.provider_payment_id is distinct from p_payment_id))
    or (v_order.channel='online' and not v_order.stripe_elements and
      (p_session_id is null or v_order.provider_session_id is distinct from p_session_id))
    or (v_order.channel='terminal' and v_order.provider_payment_id is distinct from p_payment_id) then
    raise exception 'El cargo no coincide con el pedido';
  end if;
  perform public.actv_attach_provider(p_order_id,p_account_id,p_live_mode,p_session_id,p_payment_id);
  insert into actv_payments.captures(order_id,account_id,live_mode,provider_payment_id,charge_id,amount,currency)
    values(p_order_id,p_account_id,p_live_mode,p_payment_id,p_charge_id,p_amount,lower(p_currency))
    on conflict(order_id) do nothing;
  select * into strict v_capture from actv_payments.captures where order_id=p_order_id;
  if v_capture.charge_id is distinct from p_charge_id then raise exception 'Cargo duplicado o incompatible'; end if;
  -- A closed Elements order has released its reservation. Preserve the charge for review.
  if v_order.stripe_elements and v_order.state in ('closed','review') then
    update actv_payments.orders set state='review' where id=p_order_id and state='closed';
    perform actv_payments.refresh_eligibility(p_order_id);
    return actv_payments.order_json(p_order_id);
  end if;
  return actv_payments.issue(p_order_id);
end $$;

commit;
