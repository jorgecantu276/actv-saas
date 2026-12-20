begin;

-- The directory and its exports share the same exact filters and stable order.
-- The narrower existing athlete lookup remains unchanged for Caja.
create function public.actv_operations_athletes_page(
  p_query text default '',p_club text default '',p_sort text default 'nombre_asc',
  p_offset integer default 0,p_limit integer default 50
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
  if actv_payments.role(auth.uid()) is null then raise exception 'Personal requerido' using errcode='42501'; end if;
  if p_offset is null or p_offset<0 or p_offset>1000000 or p_limit is null or p_limit not between 1 and 100
    or p_query is null or length(p_query)>120 or p_club is null or length(p_club)>256
    or p_sort is null or p_sort not in ('nombre_asc','nombre_desc','recientes')
    then raise exception 'Página inválida' using errcode='22023'; end if;
  with filtered as (
    select a from public.atletas a
    where (p_club='' or a.club=p_club)
      and (position(lower(p_query) in lower(concat_ws(' ',a.nombre,a.apellido,a.telefono,a.club)))>0
        or actv_payments.phone_search_matches(a.telefono,p_query))
  ), ordered as (
    select a,row_number() over(order by
      case when p_sort='nombre_asc' then lower((a).nombre) end asc nulls last,
      case when p_sort='nombre_asc' then lower((a).apellido) end asc nulls last,
      case when p_sort='nombre_desc' then lower((a).nombre) end desc nulls last,
      case when p_sort='nombre_desc' then lower((a).apellido) end desc nulls last,
      case when p_sort='recientes' then (a).created_at end desc nulls last,
      (a).id
    ) as ord from filtered
  ), paged as (select a,ord from ordered order by ord offset p_offset limit p_limit)
  select jsonb_build_object('total',(select count(*) from filtered),
    'rows',coalesce((select jsonb_agg(to_jsonb(a) order by ord) from paged),'[]'::jsonb)) into v_result;
  return v_result;
end $$;
revoke all on function public.actv_operations_athletes_page(text,text,text,integer,integer) from public,anon,authenticated;
grant execute on function public.actv_operations_athletes_page(text,text,text,integer,integer) to authenticated;

notify pgrst,'reload schema';
commit;
