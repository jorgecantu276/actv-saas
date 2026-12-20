begin;

-- Load an existing request only. The provider refund is independently checked
-- against this payment, merchant, amount and original request by the worker.
create function public.actv_read_mp_refund_recovery(p_operator uuid,p_order uuid,p_request uuid,p_duplicate uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare o actv_payments.orders; c actv_payments.captures; a actv_payments.mercadopago_attempts;
  r actv_payments.participant_refund_requests; d actv_payments.mp_duplicate_refunds; result jsonb;
begin
  if not actv_payments.is_manager(p_operator) then raise insufficient_privilege; end if;
  if (p_request is null)=(p_duplicate is null) then raise check_violation; end if;
  select * into strict o from actv_payments.orders where id=p_order and not live_mode
    and mercadopago_direct and channel='online' and currency='mxn';
  select * into strict c from actv_payments.captures where order_id=o.id;
  if (c.live_mode,c.provider_payment_id,c.amount,c.currency) is distinct from
      (o.live_mode,o.mercadopago_payment_id,o.amount,o.currency) then raise check_violation; end if;
  if p_duplicate is not null then
    select * into strict a from actv_payments.mercadopago_attempts
      where id=p_duplicate and order_id=o.id and payment_id<>o.mercadopago_payment_id
        and state in ('captured','reversed');
    select * into strict d from actv_payments.mp_duplicate_refunds where attempt_id=a.id;
    result:=to_jsonb(d)||jsonb_build_object('amount',o.amount,'duplicate',true);
  else
    select * into strict a from actv_payments.mercadopago_attempts where order_id=o.id and payment_id=o.mercadopago_payment_id;
    select * into strict r from actv_payments.participant_refund_requests where id=p_request and order_id=o.id
      and status in ('requested','pending','requires_action','succeeded');
    result:=to_jsonb(r)||jsonb_build_object('duplicate',false,'known_refunds',coalesce((
      select jsonb_object_agg(provider_refund_id,amount) from actv_payments.participant_refund_requests
      where order_id=o.id and id<>r.id and provider_refund_id is not null
    ),'{}'::jsonb));
  end if;
  return result||jsonb_build_object('order_id',o.id,'attempt_id',a.id,'payment_id',a.payment_id,
    'collector',o.mercadopago_collector_id,'captured',c.amount);
end $$;

revoke all on function public.actv_read_mp_refund_recovery(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.actv_read_mp_refund_recovery(uuid,uuid,uuid,uuid) to service_role;

create or replace function public.actv_admin_mp_reconciliation(p_operator uuid,p_live_mode boolean,p_order uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not actv_payments.is_manager(p_operator) then raise exception 'No autorizado' using errcode='42501'; end if;
  select jsonb_agg(to_jsonb(detail) order by detail.created_at desc) into result
  from (
    select a.id,a.payment_id,a.created_at,a.last_lookup_error,a.retry_after,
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
      and (a.last_lookup_error is not null or (
        o.mercadopago_payment_id is not null and a.payment_id<>o.mercadopago_payment_id
        and a.state in ('captured','reversed')))
    order by a.created_at desc
    limit 20
  ) detail;
  return coalesce(result,'[]'::jsonb);
end $$;

notify pgrst,'reload schema';
commit;
