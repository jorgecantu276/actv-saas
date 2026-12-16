begin;

create function public.actv_admin_mp_reconciliation(p_operator uuid,p_live_mode boolean,p_order uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not actv_payments.is_manager(p_operator) then
    raise exception 'No autorizado' using errcode='42501';
  end if;
  select jsonb_agg(to_jsonb(detail) order by detail.created_at desc) into result
  from (
    select a.id,a.payment_id,a.created_at,a.last_lookup_error,a.retry_after,
      (a.payment_id is distinct from o.mercadopago_payment_id and o.mercadopago_payment_id is not null
        and a.payment_id is not null and a.state in ('captured','reversed')) as additional_charge
    from actv_payments.mercadopago_attempts a
    join actv_payments.orders o on o.id=a.order_id
    where o.id=p_order and o.live_mode=p_live_mode and o.mercadopago_direct
      and (a.last_lookup_error is not null or (
        o.mercadopago_payment_id is not null and a.payment_id<>o.mercadopago_payment_id
        and a.state in ('captured','reversed')))
    order by a.created_at desc
    limit 20
  ) detail;
  return coalesce(result,'[]'::jsonb);
end $$;

revoke all on function public.actv_admin_mp_reconciliation(uuid,boolean,uuid) from public,anon,authenticated;
grant execute on function public.actv_admin_mp_reconciliation(uuid,boolean,uuid) to service_role;

notify pgrst,'reload schema';
commit;
