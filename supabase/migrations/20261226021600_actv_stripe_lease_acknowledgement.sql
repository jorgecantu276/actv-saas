begin;

-- Retained synchronous handlers cannot steal work from either retry path.
create or replace function public.actv_finish_stripe_event(p_account_id text,p_live_mode boolean,p_event_id text)
returns void language sql security definer set search_path='' as $$
  update actv_payments.provider_events
    set processed_at=now(),retry_lease=null,retry_lease_until=null
  where (account_id,live_mode,event_id)=(p_account_id,p_live_mode,p_event_id) and processed_at is null
    and retry_lease is null and retry_after<=now()
$$;

notify pgrst,'reload schema';
commit;
