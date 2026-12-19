begin;
create index actv_quote_requests_created_at on actv_payments.quote_requests(created_at);
create or replace function public.actv_submit_quote_request(p_id uuid, p_name text, p_company text, p_email text,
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
  -- Bound anonymous inbox floods across rotating submitted addresses. The
  -- original request is checked before the shared budget so retries still work.
  perform pg_advisory_xact_lock(20261219,19100);
  if (select count(*) from actv_payments.quote_requests where created_at>now()-interval '1 hour')>=120 then
    raise exception 'Demasiadas solicitudes' using errcode='54000';
  end if;
  insert into actv_payments.quote_requests(id,name,company,email,phone,event_name,event_date,attendees,details)
    values(p_id,btrim(p_name),btrim(coalesce(p_company,'')),normalized_email,btrim(coalesce(p_phone,'')),
      btrim(p_event_name),p_event_date,p_attendees,btrim(coalesce(p_details,'')));
  return true;
end $$;

notify pgrst,'reload schema';
commit;
