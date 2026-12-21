begin;

-- Order and count the assigned races on the server before returning one page.
-- Use the operation's local date and stable identifiers for equal-date entries.
create or replace function public.actv_operations_events(p_query text default '',p_offset integer default 0,p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date := (now() at time zone 'America/Matamoros')::date;
begin
  if auth.uid() is null then raise exception 'Inicia sesión' using errcode='42501'; end if;
  if p_offset is null or p_offset<0 or p_offset>1000000 or p_limit is null or p_limit not between 1 and 100
    or p_query is null or length(p_query)>120 then raise exception 'Página inválida' using errcode='22023'; end if;

  return (
    with assigned as materialized (
      select e.id,e.fecha, count(*) over(partition by e.fecha) as date_count
      from public.eventos e
      where actv_payments.can_operate_event(auth.uid(),e.id)
        and position(lower(p_query) in lower(e.nombre_carrera))>0
    ),
    paged as (
      select * from assigned
      order by case when fecha>=today then 0 when fecha<today then 1 else 2 end,
        case when fecha>=today then fecha end asc,
        case when fecha<today then fecha end desc, id
      offset p_offset limit p_limit
    ),
    rows as (
      select p.id,p.fecha,to_jsonb(e)||jsonb_build_object(
        'can_sell',actv_payments.can_sell(auth.uid(),e.id),
        'can_manage',actv_payments.is_manager(auth.uid()) or exists(
          select 1 from actv_payments.events c join actv_payments.members m on m.organizer_id=c.organizer_id
          where c.event_id=e.id and m.user_id=auth.uid()),
        'can_edit_logistics',actv_payments.can_edit_race_logistics(auth.uid(),e.id),
        'live_mode',coalesce(c.live_mode,false),'online_enabled',coalesce(c.online_enabled,false),'slug',c.slug,
        'ready',coalesce(a.ready,false),'same_date_count',p.date_count) as value
      from paged p join public.eventos e on e.id=p.id
      left join actv_payments.events c on c.event_id=e.id
      left join actv_payments.accounts a on a.organizer_id=c.organizer_id and a.live_mode=c.live_mode
    )
    select jsonb_build_object(
      'total',(select count(*) from assigned),
      'upcoming',(select count(*) from assigned where fecha>=today),
      'rows',coalesce((select jsonb_agg(value order by
        case when fecha>=today then 0 when fecha<today then 1 else 2 end,
        case when fecha>=today then fecha end asc,
        case when fecha<today then fecha end desc, id) from rows),'[]'::jsonb))
  );
end $$;

notify pgrst,'reload schema';
commit;
