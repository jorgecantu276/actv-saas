begin;

alter table actv_payments.provider_events
  add column last_provider_request_id text
    check (last_provider_request_id ~ '^req_[A-Za-z0-9]{1,100}$');

-- Reuse the existing lease and retry contract. Its row lock is held until
-- this transaction ends, so an expired worker cannot overwrite the reference.
create function public.actv_finish_stripe_event_with_reference(
  p_account_id text, p_live_mode boolean, p_event_id text, p_lease uuid,
  p_failure_code text, p_provider_request_id text
) returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_failure_code is null or p_provider_request_id is null
     or p_provider_request_id !~ '^req_[A-Za-z0-9]{1,100}$' then
    raise exception 'Invalid Stripe failure reference' using errcode='22023';
  end if;
  if not public.actv_finish_stripe_event_retry(p_account_id,p_live_mode,p_event_id,p_lease,p_failure_code) then
    return false;
  end if;
  update actv_payments.provider_events set last_provider_request_id=p_provider_request_id
    where (account_id,live_mode,event_id)=(p_account_id,p_live_mode,p_event_id);
  return true;
end $$;
revoke all on function public.actv_finish_stripe_event_with_reference(text,boolean,text,uuid,text,text)
  from public,anon,authenticated;
grant execute on function public.actv_finish_stripe_event_with_reference(text,boolean,text,uuid,text,text)
  to service_role;

-- Enrich only the existing bounded, manager-authorized sample.
alter function public.actv_payment_incident_page(boolean,integer,integer) set schema actv_payments;
revoke all on function actv_payments.actv_payment_incident_page(boolean,integer,integer)
  from public,anon,authenticated,service_role;
create function public.actv_payment_incident_page(p_live_mode boolean,p_offset integer,p_limit integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  page jsonb := actv_payments.actv_payment_incident_page(p_live_mode,p_offset,p_limit);
  examples jsonb;
begin
  select coalesce(jsonb_agg(item || jsonb_strip_nulls(jsonb_build_object(
      'last_provider_request_id',e.last_provider_request_id)) order by ord),'[]'::jsonb)
    into examples
    from jsonb_array_elements(page#>'{webhooks,examples}') with ordinality as sample(item,ord)
    left join actv_payments.provider_events e on e.live_mode=p_live_mode
      and e.account_id=(item->>'account_id') and e.event_id=(item->>'event_id');
  return jsonb_set(page,'{webhooks,examples}',examples);
end $$;
revoke all on function public.actv_payment_incident_page(boolean,integer,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.actv_payment_incident_page(boolean,integer,integer)
  to authenticated;

notify pgrst,'reload schema';
commit;
