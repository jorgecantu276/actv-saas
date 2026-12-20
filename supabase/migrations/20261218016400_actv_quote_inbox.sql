begin;

alter table actv_payments.quote_requests
  add column archived_at timestamptz,
  add column archived_by uuid references auth.users(id) on delete set null,
  add column archive_reason text;

create function public.actv_quote_inbox(p_offset integer, p_limit integer, p_query text, p_archived boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare query_text text := lower(btrim(coalesce(p_query,'')));
begin
  if not coalesce(public.actv_is_payment_manager(),false) then raise insufficient_privilege; end if;
  if p_offset is null or p_offset not between 0 and 1000000 or p_limit is null or p_limit not between 1 and 100
    or length(query_text)>120 or p_archived is null then
    raise exception 'Página inválida' using errcode='22023'; end if;
  return (with matching as (
    select r.* from actv_payments.quote_requests r
    where ((r.archived_at is not null)=p_archived)
      and not exists (select from public.cotizaciones c where c.quote_request_id=r.id)
      and (query_text='' or strpos(lower(concat_ws(' ',r.name,r.company,r.email,r.phone,r.event_name,r.event_date::text)),query_text)>0)
  ) select jsonb_build_object('total',(select count(*) from matching),
    'rows',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at,x.id) from
      (select * from matching order by created_at,id offset p_offset limit p_limit) x),'[]'::jsonb)));
end $$;

-- Preserve the existing caller contract and keep archived requests out of its pending list.
create or replace function public.actv_pending_quote_requests(p_offset integer default 0, p_limit integer default 25)
returns jsonb language sql stable security definer set search_path='' as $$
  select public.actv_quote_inbox(p_offset,p_limit,'',false);
$$;

create function public.actv_set_quote_request_archived(p_id uuid, p_archived boolean, p_reason text)
returns boolean language plpgsql security definer set search_path='' as $$
declare request_row actv_payments.quote_requests;
  reason text := btrim(coalesce(p_reason,''));
begin
  if not coalesce(public.actv_is_payment_manager(),false) then raise insufficient_privilege; end if;
  if p_id is null or p_archived is null or (p_archived and length(reason) not between 3 and 500) then
    raise exception 'Motivo inválido' using errcode='22023'; end if;
  select * into request_row from actv_payments.quote_requests where id=p_id for update;
  if not found or exists(select from public.cotizaciones where quote_request_id=p_id) then
    raise exception 'La solicitud ya no está pendiente' using errcode='23514'; end if;
  if (request_row.archived_at is not null)=p_archived then return true; end if;
  update actv_payments.quote_requests set
    archived_at=case when p_archived then now() else null end,
    archived_by=case when p_archived then auth.uid() else null end,
    archive_reason=case when p_archived then reason else null end where id=p_id;
  return found;
end $$;

-- An archived request must be reopened before a stale quote draft can consume it.
-- The row lock serializes conversion with archive/reopen.
create function actv_payments.require_pending_quote_request() returns trigger
language plpgsql security definer set search_path='' as $$
declare archived timestamptz;
begin
  if new.quote_request_id is null then return new; end if;
  if tg_op='UPDATE' and new.quote_request_id is not distinct from old.quote_request_id then return new; end if;
  select archived_at into archived from actv_payments.quote_requests where id=new.quote_request_id for share;
  if not found or archived is not null then raise exception 'Reactiva la solicitud antes de cotizar' using errcode='23514'; end if;
  return new;
end $$;
revoke all on function actv_payments.require_pending_quote_request() from public,anon,authenticated;
do $$ begin
  if to_regclass('public.cotizaciones') is not null then
    create trigger actv_pending_quote_request_guard before insert or update of quote_request_id on public.cotizaciones
      for each row execute function actv_payments.require_pending_quote_request();
  end if;
end $$;

create function public.actv_quote_history(p_offset integer,p_limit integer,p_query text,p_sort text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare query_text text := lower(btrim(coalesce(p_query,'')));
begin
  if not coalesce(public.actv_is_payment_manager(),false) then raise insufficient_privilege; end if;
  if p_offset is null or p_offset not between 0 and 1000000 or p_limit is null or p_limit not between 1 and 100
    or length(query_text)>120 or p_sort is null or p_sort not in ('reciente','antigua','az','za') then
    raise exception 'Página inválida' using errcode='22023'; end if;
  return (with matching as (
    select c.id,c.created_at,c.nombre_evento,to_jsonb(c)||jsonb_build_object('clientes',to_jsonb(cl)) as quote_data
    from public.cotizaciones c left join public.clientes cl on cl.id=c.cliente_id
    where query_text='' or strpos(lower(concat_ws(' ',c.nombre_evento,cl.nombre_completo,'COT-'||lpad(c.folio::text,greatest(4,length(c.folio::text)),'0'))),query_text)>0
  ), numbered as (
    select quote_data,row_number() over (order by
      case when p_sort='reciente' then created_at end desc,
      case when p_sort='antigua' then created_at end asc,
      case when p_sort='az' then lower(nombre_evento) end asc,
      case when p_sort='za' then lower(nombre_evento) end desc,id) as ord from matching
  ) select jsonb_build_object('total',(select count(*) from matching),'rows',coalesce((select jsonb_agg(quote_data order by ord)
    from (select * from numbered order by ord offset p_offset limit p_limit) page),'[]'::jsonb)));
end $$;

revoke all on function public.actv_quote_history(integer,integer,text,text) from public,anon,authenticated;
grant execute on function public.actv_quote_history(integer,integer,text,text) to authenticated;
revoke all on function public.actv_quote_inbox(integer,integer,text,boolean), public.actv_set_quote_request_archived(uuid,boolean,text) from public,anon,authenticated;
grant execute on function public.actv_quote_inbox(integer,integer,text,boolean), public.actv_set_quote_request_archived(uuid,boolean,text) to authenticated;
notify pgrst,'reload schema';
commit;
