begin;
alter table actv_payments.organizers add column mercadopago_oauth_generation uuid;

-- A state can be consumed once. The PKCE verifier is encrypted by the server
-- before it enters PostgreSQL; neither the verifier nor the state is stored raw.
create table actv_payments.mercadopago_oauth_states (
  state_hash text primary key check (state_hash ~ '^[a-f0-9]{64}$'),
  browser_hash text not null check (browser_hash ~ '^[a-f0-9]{64}$'),
  organizer_id uuid not null references actv_payments.organizers,
  event_id uuid not null references actv_payments.events(event_id),
  operator_id uuid not null,
  generation uuid not null,
  live_mode boolean not null,
  verifier_ciphertext text not null check (length(verifier_ciphertext) between 40 and 1024),
  expires_at timestamptz not null default now() + interval '10 minutes'
);
alter table actv_payments.mercadopago_oauth_states enable row level security;
revoke all on actv_payments.mercadopago_oauth_states from public,anon,authenticated,service_role;

create function public.actv_mp_oauth_begin(p_operator uuid,p_event_id uuid,p_live_mode boolean,
  p_state_hash text,p_browser_hash text,p_verifier_ciphertext text) returns void
language plpgsql security definer set search_path='' as $$
declare v_organizer uuid; v_generation uuid:=gen_random_uuid();
begin
  select e.organizer_id into v_organizer from actv_payments.events e
    join actv_payments.organizers o on o.id=e.organizer_id
    where e.event_id=p_event_id and e.live_mode=p_live_mode
      and o.payment_provider_preference='mercadopago'
      and actv_payments.can_manage(p_operator,e.organizer_id);
  if v_organizer is null then raise exception 'Organizador no autorizado' using errcode='42501'; end if;
  update actv_payments.organizers set mercadopago_oauth_generation=v_generation where id=v_organizer;
  delete from actv_payments.mercadopago_oauth_states where expires_at <= now();
  delete from actv_payments.mercadopago_oauth_states where organizer_id=v_organizer and live_mode=p_live_mode;
  insert into actv_payments.mercadopago_oauth_states
    (state_hash,browser_hash,organizer_id,event_id,operator_id,generation,live_mode,verifier_ciphertext)
    values(p_state_hash,p_browser_hash,v_organizer,p_event_id,p_operator,v_generation,p_live_mode,p_verifier_ciphertext);
end $$;

create function public.actv_mp_oauth_consume(p_state_hash text,p_browser_hash text,p_live_mode boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_state actv_payments.mercadopago_oauth_states;
begin
  delete from actv_payments.mercadopago_oauth_states
    where state_hash=p_state_hash and browser_hash=p_browser_hash and live_mode=p_live_mode and expires_at>now()
    returning * into v_state;
  if v_state.state_hash is null then return null; end if;
  -- Revoked membership or a changed provider invalidates an outstanding link.
  if not exists (select 1 from actv_payments.events e join actv_payments.organizers o on o.id=e.organizer_id
      where e.event_id=v_state.event_id and e.organizer_id=v_state.organizer_id and e.live_mode=v_state.live_mode
      and o.payment_provider_preference='mercadopago'
      and o.mercadopago_oauth_generation=v_state.generation
      and actv_payments.can_manage(v_state.operator_id,v_state.organizer_id)) then return null; end if;
  return jsonb_build_object('organizer_id',v_state.organizer_id,'event_id',v_state.event_id,
    'operator_id',v_state.operator_id,'generation',v_state.generation,'live_mode',v_state.live_mode,'verifier_ciphertext',v_state.verifier_ciphertext);
end $$;

revoke all on function public.actv_mp_oauth_begin(uuid,uuid,boolean,text,text,text),
  public.actv_mp_oauth_consume(text,text,boolean) from public,anon,authenticated;
grant execute on function public.actv_mp_oauth_begin(uuid,uuid,boolean,text,text,text),
  public.actv_mp_oauth_consume(text,text,boolean) to service_role;
notify pgrst,'reload schema';
commit;
