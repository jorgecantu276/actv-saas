begin;

-- Keep the existing quote and folio record. Follow-up is an administrative
-- observation, independent of a contract, an invoice, an event or a payment.
do $$ begin
  if to_regclass('public.cotizaciones') is not null then
    alter table public.cotizaciones add column followup_revision integer not null default 0 check(followup_revision>=0);
    create table actv_payments.quote_followups (
      request_id uuid primary key,
      quote_id uuid not null references public.cotizaciones(id) on delete restrict,
      revision integer not null check(revision>0),
      actor uuid not null,
      previous_state text,
      recorded_state text not null check(recorded_state in ('Borrador','Enviada','Aceptada','Rechazada','Cancelada')),
      note text not null check(length(btrim(note)) between 3 and 500),
      recorded_at timestamptz not null default now(),
      unique(quote_id,revision)
    );
    alter table actv_payments.quote_followups enable row level security;
    revoke all on actv_payments.quote_followups from public,anon,authenticated,service_role;
    create trigger actv_quote_followups_immutable before update or delete on actv_payments.quote_followups
      for each row execute function actv_payments.guard_registration_audit();
  end if;
end $$;

create function actv_payments.guard_quote_followup() returns trigger
language plpgsql set search_path='' as $$
begin
  if current_user='authenticated' then
    if tg_op='INSERT' then
      if new.estado is distinct from 'Borrador' or new.followup_revision<>0 then raise insufficient_privilege; end if;
    elsif old.estado is distinct from new.estado or old.followup_revision is distinct from new.followup_revision then
      raise insufficient_privilege;
    elsif old.followup_revision>0 and
      (to_jsonb(old)-'estado'-'followup_revision') is distinct from (to_jsonb(new)-'estado'-'followup_revision') then
      raise exception 'Conserva la propuesta anterior y prepara una nueva cotización' using errcode='23514';
    end if;
  end if;
  return new;
end $$;
revoke all on function actv_payments.guard_quote_followup() from public,anon,authenticated;
do $$ begin
  if to_regclass('public.cotizaciones') is not null then
    create trigger actv_guard_quote_followup before insert or update on public.cotizaciones
      for each row execute function actv_payments.guard_quote_followup();
  end if;
end $$;

create function public.actv_quote_followup(p_quote_id uuid,p_offset integer default 0,p_limit integer default 20)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare state text; rev integer;
begin
  if not coalesce(public.actv_is_payment_manager(),false) then raise insufficient_privilege; end if;
  if p_quote_id is null or p_offset is null or p_offset not between 0 and 1000000
    or p_limit is null or p_limit not between 1 and 100 then raise exception 'Página inválida' using errcode='22023'; end if;
  select c.estado,c.followup_revision into state,rev from public.cotizaciones c where id=p_quote_id;
  if not found then raise exception 'Cotización no disponible' using errcode='P0002'; end if;
  return jsonb_build_object('state',state,'revision',rev,
    'total',(select count(*) from actv_payments.quote_followups where quote_id=p_quote_id),
    'rows',coalesce((select jsonb_agg(to_jsonb(r) order by r.revision desc) from (
      select f.revision,f.previous_state,f.recorded_state,f.note,f.recorded_at,
        coalesce(p.nombre_completo,'Personal de ACTV') as actor_name
      from actv_payments.quote_followups f left join public.perfiles p on p.id=f.actor
      where f.quote_id=p_quote_id order by f.revision desc offset p_offset limit p_limit
    ) r),'[]'::jsonb));
end $$;

create function public.actv_set_quote_followup(p_quote_id uuid,p_expected_revision integer,p_state text,
  p_note text,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare state text; rev integer; existing record; note_text text:=btrim(p_note);
begin
  perform pg_advisory_xact_lock(20261126,12100);
  if not coalesce(public.actv_is_payment_manager(),false) then raise insufficient_privilege; end if;
  if p_quote_id is null or p_request_id is null or p_expected_revision is null or p_expected_revision<0
    or p_state is null or p_state not in ('Borrador','Enviada','Aceptada','Rechazada','Cancelada')
    or note_text is null or length(note_text) not between 3 and 500 then raise exception 'Revisa el seguimiento' using errcode='22023'; end if;
  select c.estado,c.followup_revision into state,rev from public.cotizaciones c where c.id=p_quote_id for update;
  if not found then raise exception 'Cotización no disponible' using errcode='P0002'; end if;
  select * into existing from actv_payments.quote_followups where request_id=p_request_id;
  if found then
    if existing.actor is distinct from auth.uid() or existing.quote_id<>p_quote_id
      or existing.revision<>p_expected_revision+1 or existing.recorded_state<>p_state or existing.note<>note_text then
      raise exception 'La solicitud ya está asociada a otro seguimiento' using errcode='23505';
    end if;
    return public.actv_quote_followup(p_quote_id,0,20);
  end if;
  if rev<>p_expected_revision then raise exception 'La cotización cambió. Consulta su estado actual.' using errcode='40001'; end if;
  if lower(state) is not distinct from lower(p_state) then raise exception 'Selecciona un estado distinto' using errcode='22023'; end if;
  update public.cotizaciones set estado=p_state,followup_revision=rev+1 where id=p_quote_id;
  insert into actv_payments.quote_followups(request_id,quote_id,revision,actor,previous_state,recorded_state,note)
    values(p_request_id,p_quote_id,rev+1,auth.uid(),state,p_state,note_text);
  return public.actv_quote_followup(p_quote_id,0,20);
end $$;

-- Keep the original four-argument API and use the same filtered query when a
-- staff member explicitly selects a commercial follow-up state.
create function public.actv_quote_history(p_offset integer,p_limit integer,p_query text,p_sort text,p_state text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare query_text text:=lower(btrim(coalesce(p_query,'')));
begin
  if not coalesce(public.actv_is_payment_manager(),false) then raise insufficient_privilege; end if;
  if p_offset is null or p_offset not between 0 and 1000000 or p_limit is null or p_limit not between 1 and 100
    or length(query_text)>120 or p_sort is null or p_sort not in ('reciente','antigua','az','za')
    or p_state is null or p_state not in ('','Borrador','Enviada','Aceptada','Rechazada','Cancelada') then
    raise exception 'Página inválida' using errcode='22023';
  end if;
  return (with matching as (
    select c.id,c.created_at,c.nombre_evento,to_jsonb(c)||jsonb_build_object('clientes',to_jsonb(cl)) as quote_data
    from public.cotizaciones c left join public.clientes cl on cl.id=c.cliente_id
    where (p_state='' or lower(c.estado)=lower(p_state))
      and (query_text='' or strpos(lower(concat_ws(' ',c.nombre_evento,cl.nombre_completo,'COT-'||lpad(c.folio::text,greatest(4,length(c.folio::text)),'0'))),query_text)>0)
  ), numbered as (
    select quote_data,row_number() over(order by
      case when p_sort='reciente' then created_at end desc,
      case when p_sort='antigua' then created_at end asc,
      case when p_sort='az' then lower(nombre_evento) end asc,
      case when p_sort='za' then lower(nombre_evento) end desc,id) as ord from matching
  ) select jsonb_build_object('total',(select count(*) from matching),'rows',coalesce((select jsonb_agg(quote_data order by ord)
    from (select * from numbered order by ord offset p_offset limit p_limit) page),'[]'::jsonb)));
end $$;

create or replace function public.actv_quote_history(p_offset integer,p_limit integer,p_query text,p_sort text)
returns jsonb language sql stable security definer set search_path='' as $$
  select public.actv_quote_history(p_offset,p_limit,p_query,p_sort,'')
$$;
revoke all on function public.actv_quote_followup(uuid,integer,integer),
  public.actv_set_quote_followup(uuid,integer,text,text,uuid),
  public.actv_quote_history(integer,integer,text,text,text) from public,anon,authenticated;
grant execute on function public.actv_quote_followup(uuid,integer,integer),
  public.actv_set_quote_followup(uuid,integer,text,text,uuid),
  public.actv_quote_history(integer,integer,text,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
