begin;

create table actv_payments.quote_requests (
  id uuid primary key,
  name text not null,
  company text not null default '',
  email text not null,
  phone text not null default '',
  event_name text not null,
  event_date date,
  attendees integer not null check (attendees between 1 and 100000),
  details text not null default '',
  created_at timestamptz not null default now()
);
alter table actv_payments.quote_requests enable row level security;
revoke all on actv_payments.quote_requests from public, anon, authenticated;
create index actv_quote_requests_email_date on actv_payments.quote_requests(email, created_at desc);

do $$ begin
  if to_regclass('public.cotizaciones') is not null then
    alter table public.cotizaciones add column quote_request_id uuid unique
      references actv_payments.quote_requests(id) on delete restrict;
  end if;
end $$;

create function public.actv_submit_quote_request(p_id uuid, p_name text, p_company text, p_email text,
  p_phone text, p_event_name text, p_event_date date, p_attendees integer, p_details text)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  existing actv_payments.quote_requests;
  normalized_email text := lower(btrim(p_email));
begin
  if p_id is null or p_attendees is null or p_attendees not between 1 and 100000
    or coalesce(length(btrim(p_name)),0) not between 2 and 120
    or coalesce(length(btrim(p_event_name)),0) not between 2 and 160
    or coalesce(length(normalized_email),0) not between 5 and 254
    or normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or length(coalesce(p_company,''))>160 or coalesce(length(btrim(p_phone)),0) not between 7 and 30
    or length(coalesce(p_details,''))>1500 then
    raise exception 'Datos de solicitud inválidos' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_id::text,15300));
  select * into existing from actv_payments.quote_requests where id=p_id;
  if found then
    if existing.email=normalized_email and existing.name=btrim(p_name) and existing.event_name=btrim(p_event_name)
      and existing.company=btrim(coalesce(p_company,'')) and existing.phone=btrim(coalesce(p_phone,''))
      and existing.event_date is not distinct from p_event_date and existing.attendees=p_attendees
      and existing.details=btrim(coalesce(p_details,'')) then return true; end if;
    raise exception 'La solicitud ya fue utilizada' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(normalized_email,15301));
  if (select count(*) from actv_payments.quote_requests where email=normalized_email and created_at>now()-interval '24 hours')>=5 then
    raise exception 'Demasiadas solicitudes' using errcode='54000';
  end if;
  insert into actv_payments.quote_requests(id,name,company,email,phone,event_name,event_date,attendees,details)
    values(p_id,btrim(p_name),btrim(coalesce(p_company,'')),normalized_email,btrim(coalesce(p_phone,'')),
      btrim(p_event_name),p_event_date,p_attendees,btrim(coalesce(p_details,'')));
  return true;
end $$;

create function public.actv_pending_quote_requests(p_offset integer default 0, p_limit integer default 25)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not coalesce(public.actv_is_payment_manager(),false) then raise insufficient_privilege; end if;
  if p_offset is null or p_offset not between 0 and 1000000 or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Página inválida' using errcode='22023'; end if;
  return (with pending as (
    select r.* from actv_payments.quote_requests r where not exists (
      select from public.cotizaciones c where c.quote_request_id=r.id)
  ) select jsonb_build_object('total',(select count(*) from pending),
    'rows',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at,x.id) from
      (select * from pending order by created_at,id offset p_offset limit p_limit) x),'[]'::jsonb)));
end $$;

revoke all on function public.actv_submit_quote_request(uuid,text,text,text,text,text,date,integer,text),
  public.actv_pending_quote_requests(integer,integer) from public,anon,authenticated;
grant execute on function public.actv_submit_quote_request(uuid,text,text,text,text,text,date,integer,text) to anon,authenticated;
grant execute on function public.actv_pending_quote_requests(integer,integer) to authenticated;
notify pgrst,'reload schema';
commit;
