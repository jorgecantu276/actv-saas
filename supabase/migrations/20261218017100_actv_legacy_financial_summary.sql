begin;

-- The retained source records amounts per folio, with no authoritative order
-- capture. This read is an administrative operational inventory, outside the
-- provider-mode financial ledger. Include incomplete rows in counts.
create function public.actv_legacy_financial_summary(
  p_query text default '', p_offset integer default 0, p_limit integer default 25,
  p_event_id uuid default null
) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not coalesce(public.actv_is_payment_manager(), false) then raise insufficient_privilege; end if;
  if p_query is null or length(p_query)>120 or p_offset is null or p_offset not between 0 and 1000000
    or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Página inválida' using errcode='22023';
  end if;
  with retained as (
    select r.evento_id, e.fecha, coalesce(e.nombre_carrera,'Carrera sin identificar') as race,
      r.usuario_id,
      case when btrim(r.monto_pagado::text) ~ '^[0-9]{1,12}([.][0-9]{1,2})?$'
        then round(btrim(r.monto_pagado::text)::numeric*100)::bigint end as amount_minor
    from public.inscripciones r left join public.eventos e on e.id=r.evento_id
    where r.actv_order_item_id is null
      and (p_event_id is null or r.evento_id=p_event_id)
      and strpos(lower(coalesce(e.nombre_carrera,'Carrera sin identificar')),lower(btrim(p_query)))>0
  ), grouped as (
    select evento_id as event_id, fecha as event_date, race as event_name,
      count(*) as registrations, coalesce(sum(amount_minor),0) as nominal_minor,
      count(*) filter(where amount_minor is null) as unknown_amount,
      count(*) filter(where usuario_id is null) as missing_operator
    from retained group by evento_id,fecha,race
  ), numbered as (
    select *,row_number() over(order by event_date desc nulls last,event_name,event_id nulls last) as ord from grouped
  ), page as (
    select * from numbered order by ord offset p_offset limit p_limit
  )
  select jsonb_build_object(
    'total', (select count(*) from grouped),
    'summary', (select jsonb_build_object(
      'registrations',coalesce(sum(registrations),0),'nominal_minor',coalesce(sum(nominal_minor),0),
      'unknown_amount',coalesce(sum(unknown_amount),0),'missing_operator',coalesce(sum(missing_operator),0)) from grouped),
    'rows',coalesce((select jsonb_agg(to_jsonb(page)-'ord' order by ord) from page),'[]'::jsonb)
  ) into result;
  return result;
end $$;
revoke all on function public.actv_legacy_financial_summary(text,integer,integer,uuid) from public,anon,authenticated;
grant execute on function public.actv_legacy_financial_summary(text,integer,integer,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
