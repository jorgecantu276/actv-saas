begin;

create index actv_orders_unresolved_online_buyer
  on actv_payments.orders (lower(buyer_email), live_mode, created_at desc, id desc)
  where channel='online' and state in ('pending','review');

create function public.actv_my_unresolved_online_orders(p_live_mode boolean, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  email text := actv_payments.verified_email(auth.uid());
begin
  if email is null then raise insufficient_privilege; end if;
  return (
    with owned_orders as (
      select o.id, o.state, o.created_at, o.status_token,
        coalesce(o.acceptance_context#>>'{event,name}', e.nombre_carrera) as event_name
      from actv_payments.orders o
      join public.eventos e on e.id=o.event_id
      where o.channel='online' and o.live_mode=p_live_mode
        and o.state in ('pending','review') and lower(o.buyer_email)=email
      order by o.created_at desc, o.id desc
      offset greatest(0,coalesce(p_offset,0)) limit 11
    )
    select jsonb_build_object(
      'orders',coalesce((
        select jsonb_agg(jsonb_build_object(
          'event_name',orders.event_name,'status',orders.state,'created_at',orders.created_at,
          'status_path','/registro/estado?orden=' || orders.id || '#token=' || orders.status_token
        ) order by orders.created_at desc,orders.id desc)
        from (select * from owned_orders order by created_at desc,id desc limit 10) orders
      ),'[]'::jsonb),
      'has_more',(select count(*)>10 from owned_orders)
    )
  );
end $$;

revoke all on function public.actv_my_unresolved_online_orders(boolean,integer)
  from public, anon, authenticated, service_role;
grant execute on function public.actv_my_unresolved_online_orders(boolean,integer) to authenticated;

commit;
