begin;

-- A STABLE function and the existing STABLE page RPCs share the calling
-- SELECT's MVCC snapshot. This keeps every page of a download on the same
-- database view, including updates that leave counts and IDs unchanged.
-- Keep the role, filter and order authority in the existing page functions.
create function public.actv_operations_export(
  p_kind text, p_query text default '', p_sort text default null,
  p_club text default '', p_event_id uuid default null, p_filter text default 'all'
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_page jsonb;
  v_rows jsonb:='[]'::jsonb;
  v_total bigint;
  v_offset integer:=0;
  v_limit constant integer:=100;
begin
  if actv_payments.role(auth.uid()) is null then raise insufficient_privilege; end if;
  if p_kind is null or p_kind not in ('athletes','clubs','roster') then
    raise exception 'Tipo de exportación inválido' using errcode='22023'; end if;
  if p_kind='roster' and (p_event_id is null or actv_payments.can_sell(auth.uid(),p_event_id) is distinct from true) then
    raise insufficient_privilege; end if;

  loop
    case p_kind
      when 'athletes' then v_page:=public.actv_operations_athletes_page(p_query,p_club,coalesce(p_sort,'nombre_asc'),v_offset,v_limit);
      when 'clubs' then v_page:=public.actv_operations_clubs(p_query,v_offset,v_limit,coalesce(p_sort,'az'));
      when 'roster' then v_page:=public.actv_operations_roster(p_event_id,p_query,v_offset,v_limit,p_filter,coalesce(p_sort,'folio_asc'));
    end case;
    v_total:=coalesce(v_total,(v_page->>'total')::bigint);
    if v_total is null or v_total<0 or (v_page->>'total')::bigint is distinct from v_total
      or jsonb_typeof(v_page->'rows') is distinct from 'array'
      or jsonb_array_length(v_page->'rows')<>least(v_limit,v_total-v_offset) then
      raise exception 'No se confirmó el contenido de la exportación.'; end if;
    if p_kind='roster' and (v_page->>'can_sell')::boolean is distinct from true then
      raise insufficient_privilege; end if;
    v_rows:=v_rows||(v_page->'rows');
    exit when v_offset+v_limit>=v_total;
    v_offset:=v_offset+v_limit;
  end loop;

  if (select count(distinct value->>'id') from jsonb_array_elements(v_rows) as entry(value))<>v_total then
    raise exception 'No se confirmó la identidad de todos los registros de la exportación.'; end if;
  return jsonb_build_object('total',v_total,'rows',v_rows);
end $$;
revoke all on function public.actv_operations_export(text,text,text,text,uuid,text) from public,anon,authenticated;
grant execute on function public.actv_operations_export(text,text,text,text,uuid,text) to authenticated;

notify pgrst,'reload schema';
commit;
