begin;

-- Add only the order context needed to distinguish incidents. Amount is the original requested amount in minor units.
create or replace function public.actv_payment_health(p_live_mode boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_queue jsonb;
begin
  if not actv_payments.is_manager(auth.uid()) then
    raise exception 'No autorizado' using errcode='42501';
  end if;
  if p_live_mode is null then
    raise exception 'Se requiere el modo de pago' using errcode='22023';
  end if;
  with flags as (
    select order_id,true as expired,false as review,false as mp_pending,false as mp_unmatched
      from actv_payments.expired_payment_orders(p_live_mode) where provider_reference
    union all
    select id,false,true,false,false from actv_payments.orders where live_mode=p_live_mode and state='review'
    union all
    select order_id,false,false,true,last_lookup_error='mercadopago_payment_not_found'
      from actv_payments.overdue_mp_attempts(p_live_mode)
  ), cases as (
    select order_id,bool_or(expired) as expired,bool_or(review) as review,
      bool_or(mp_pending) as mp_pending,coalesce(bool_or(mp_unmatched),false) as mp_unmatched
      from flags group by order_id
  ), sample as (
    select cases.*,o.created_at,o.payment_provider,
      coalesce(o.acceptance_context#>>'{event,name}',e.nombre_carrera) as event_name,
      o.amount,o.currency
      from cases join actv_payments.orders o on o.id=cases.order_id
      join public.eventos e on e.id=o.event_id
      order by o.created_at,cases.order_id limit 20
  )
  select jsonb_build_object('total',(select count(*) from cases),
    'orders',coalesce((select jsonb_agg(to_jsonb(s) order by s.created_at,s.order_id) from sample s),'[]'::jsonb))
    into v_queue;
  return actv_payments.payment_health(p_live_mode)||jsonb_build_object(
    'backlog',actv_payments.payment_backlog(p_live_mode),'backlog_queue',v_queue);
end $$;
revoke all on function public.actv_payment_health(boolean) from public,anon,authenticated,service_role;
grant execute on function public.actv_payment_health(boolean) to authenticated;

notify pgrst,'reload schema';
commit;
