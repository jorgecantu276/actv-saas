begin;
create table actv_payments.mercadopago_credentials (
  organizer_id uuid not null,
  live_mode boolean not null,
  collector_id text not null,
  public_key text not null check(length(public_key) between 8 and 512),
  access_ciphertext text not null check(length(access_ciphertext) between 40 and 12000),
  refresh_ciphertext text not null check(length(refresh_ciphertext) between 40 and 12000),
  expires_at timestamptz not null,
  refresh_claim uuid,
  refresh_started timestamptz,
  needs_reauthorization boolean not null default false,
  primary key(organizer_id,live_mode),
  foreign key(organizer_id,live_mode,collector_id)
    references actv_payments.mercadopago_accounts(organizer_id,live_mode,collector_id)
);
alter table actv_payments.mercadopago_credentials enable row level security;
revoke all on actv_payments.mercadopago_credentials from public,anon,authenticated,service_role;

create function public.actv_mp_oauth_save(p_operator uuid,p_event_id uuid,p_organizer uuid,p_generation uuid,p_live_mode boolean,
  p_collector text,p_public_key text,p_access text,p_refresh text,p_expires_at timestamptz)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform 1 from actv_payments.events e join actv_payments.organizers o on o.id=e.organizer_id
      where e.event_id=p_event_id and e.organizer_id=p_organizer and e.live_mode=p_live_mode
      and o.mercadopago_oauth_generation=p_generation
      and o.payment_provider_preference='mercadopago' and actv_payments.can_manage(p_operator,p_organizer)
      for update of o;
  if not found or p_expires_at <= now()+interval '5 minutes' then
    raise exception 'Conexión no autorizada o vencida' using errcode='42501'; end if;
  insert into actv_payments.mercadopago_accounts(organizer_id,live_mode,collector_id,ready)
    values(p_organizer,p_live_mode,p_collector,true)
    on conflict(organizer_id,live_mode) do update set ready=true
      where mercadopago_accounts.collector_id=excluded.collector_id;
  if not found then raise exception 'Otra cuenta está vinculada' using errcode='23514'; end if;
  insert into actv_payments.mercadopago_credentials
    (organizer_id,live_mode,collector_id,public_key,access_ciphertext,refresh_ciphertext,expires_at)
    values(p_organizer,p_live_mode,p_collector,p_public_key,p_access,p_refresh,p_expires_at)
    on conflict(organizer_id,live_mode) do update set public_key=excluded.public_key,
      access_ciphertext=excluded.access_ciphertext,refresh_ciphertext=excluded.refresh_ciphertext,
      expires_at=excluded.expires_at,refresh_claim=null,refresh_started=null,needs_reauthorization=false
    where mercadopago_credentials.collector_id=excluded.collector_id;
  if not found then raise exception 'Otra cuenta está vinculada' using errcode='23514'; end if;
end $$;

-- Only a service worker can read ciphertext, and it resolves the organizer from
-- an event or from the immutable seller identity of a previously created order.
create function public.actv_mp_oauth_credentials(p_event_id uuid,p_order_id uuid,p_live_mode boolean)
returns jsonb language sql stable security definer set search_path='' as $$
  select to_jsonb(c) from actv_payments.mercadopago_credentials c
  join actv_payments.mercadopago_accounts a using(organizer_id,live_mode,collector_id)
  where c.live_mode=p_live_mode and a.ready and not c.needs_reauthorization and (
    (p_event_id is not null and p_order_id is null and exists(select 1 from actv_payments.events e
      where e.event_id=p_event_id and e.organizer_id=c.organizer_id and e.live_mode=c.live_mode))
    or (p_order_id is not null and p_event_id is null and exists(select 1 from actv_payments.orders o
      where o.id=p_order_id and o.organizer_id=c.organizer_id and o.live_mode=c.live_mode
      and o.payment_provider='mercadopago' and o.mercadopago_collector_id=c.collector_id)))
$$;

create function public.actv_mp_oauth_claim_refresh(p_organizer uuid,p_live_mode boolean,p_collector text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c actv_payments.mercadopago_credentials;
begin
  select * into c from actv_payments.mercadopago_credentials where organizer_id=p_organizer
    and live_mode=p_live_mode and collector_id=p_collector for update;
  if not found or c.needs_reauthorization then return null; end if;
  if c.refresh_claim is not null then
    if c.refresh_started < now()-interval '2 minutes' then
      update actv_payments.mercadopago_credentials set needs_reauthorization=true where organizer_id=p_organizer and live_mode=p_live_mode;
      update actv_payments.mercadopago_accounts set ready=false where organizer_id=p_organizer and live_mode=p_live_mode;
    end if;
    return null;
  end if;
  if c.expires_at>now()+interval '5 minutes' then return to_jsonb(c); end if;
  update actv_payments.mercadopago_credentials set refresh_claim=gen_random_uuid(),refresh_started=clock_timestamp()
    where organizer_id=p_organizer and live_mode=p_live_mode returning * into c;
  return to_jsonb(c);
end $$;

create function public.actv_mp_oauth_finish_refresh(p_organizer uuid,p_live_mode boolean,p_collector text,
  p_claim uuid,p_access text,p_refresh text,p_public_key text,p_expires_at timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  update actv_payments.mercadopago_credentials set access_ciphertext=p_access,refresh_ciphertext=p_refresh,
    public_key=p_public_key,expires_at=p_expires_at,refresh_claim=null,refresh_started=null
    where organizer_id=p_organizer and live_mode=p_live_mode and collector_id=p_collector
      and refresh_claim=p_claim and not needs_reauthorization and p_expires_at>now()+interval '5 minutes';
  return found;
end $$;

create function public.actv_mp_organizer_status(p_event_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
  if not exists(select 1 from actv_payments.events e where e.event_id=p_event_id
      and actv_payments.can_manage(auth.uid(),e.organizer_id)) then
    raise exception 'Organizador no autorizado' using errcode='42501'; end if;
  select jsonb_build_object('provider',o.payment_provider_preference,'ready',coalesce(a.ready,false)
      and c.organizer_id is not null and not c.needs_reauthorization,'online_enabled',e.mercadopago_enabled,
      'collector_id',a.collector_id,'live_mode',e.live_mode)
    into v_result from actv_payments.events e join actv_payments.organizers o on o.id=e.organizer_id
    left join actv_payments.mercadopago_accounts a on a.organizer_id=e.organizer_id and a.live_mode=e.live_mode
    left join actv_payments.mercadopago_credentials c on c.organizer_id=e.organizer_id and c.live_mode=e.live_mode
    where e.event_id=p_event_id;
  return v_result;
end $$;

create function public.actv_mp_configure_event(p_event_id uuid,p_enabled boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s jsonb;
begin
  s:=public.actv_mp_organizer_status(p_event_id);
  if (s->>'live_mode')::boolean or (p_enabled and
      (s->>'provider' is distinct from 'mercadopago' or not (s->>'ready')::boolean)) then
    raise exception 'Conexión de prueba no disponible' using errcode='23514'; end if;
  update actv_payments.events set mercadopago_enabled=p_enabled where event_id=p_event_id;
  return public.actv_mp_organizer_status(p_event_id);
end $$;

-- The webhook signature authenticates the provider payment id, not ACTV's
-- attempt_id query parameter. Discard a notice proved to belong elsewhere,
-- without overwriting a newer notice received during the provider read.
create function public.actv_mp_discard_foreign_notice(p_attempt_id uuid,p_payment_id text,p_notice_version bigint)
returns void language sql security definer set search_path='' as $$
  update actv_payments.mercadopago_attempts set notice_payment_id=null,checked_at=null
    where id=p_attempt_id and payment_id is null and notice_payment_id=p_payment_id and notice_version=p_notice_version
$$;

revoke all on function public.actv_mp_oauth_save(uuid,uuid,uuid,uuid,boolean,text,text,text,text,timestamptz),
 public.actv_mp_oauth_credentials(uuid,uuid,boolean),public.actv_mp_oauth_claim_refresh(uuid,boolean,text),
 public.actv_mp_oauth_finish_refresh(uuid,boolean,text,uuid,text,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.actv_mp_oauth_save(uuid,uuid,uuid,uuid,boolean,text,text,text,text,timestamptz),
 public.actv_mp_oauth_credentials(uuid,uuid,boolean),public.actv_mp_oauth_claim_refresh(uuid,boolean,text),
 public.actv_mp_oauth_finish_refresh(uuid,boolean,text,uuid,text,text,text,timestamptz) to service_role;
revoke all on function public.actv_mp_discard_foreign_notice(uuid,text,bigint) from public,anon,authenticated;
grant execute on function public.actv_mp_discard_foreign_notice(uuid,text,bigint) to service_role;
revoke all on function public.actv_mp_organizer_status(uuid),public.actv_mp_configure_event(uuid,boolean)
  from public,anon,authenticated;
grant execute on function public.actv_mp_organizer_status(uuid),public.actv_mp_configure_event(uuid,boolean) to authenticated;
notify pgrst,'reload schema';
commit;
