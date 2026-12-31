-- Service existing obligations in the originating mode. Never enable live checkout.
begin;

-- Historical cases were all collected by the sandbox worker.
alter table actv_payments.mercadopago_chargebacks
  add column live_mode boolean not null default false,
  drop constraint mercadopago_chargebacks_pkey,
  add primary key (live_mode,case_id);
create index actv_mp_case_due on actv_payments.mercadopago_chargebacks(live_mode,check_after,case_id);

alter table actv_payments.mercadopago_attempts add column live_mode boolean;
update actv_payments.mercadopago_attempts a set live_mode=o.live_mode
  from actv_payments.orders o where o.id=a.order_id;
alter table actv_payments.orders add constraint actv_order_mode_identity unique(id,live_mode);
alter table actv_payments.mercadopago_attempts
  alter column live_mode set not null,
  drop constraint mercadopago_attempts_payment_id_key,
  add unique(live_mode,payment_id),
  add constraint actv_attempt_order_mode foreign key(order_id,live_mode) references actv_payments.orders(id,live_mode);
create function actv_payments.mp_attempt_mode() returns trigger language plpgsql set search_path='' as $$
begin
  select live_mode into strict new.live_mode from actv_payments.orders where id=new.order_id and mercadopago_direct;
  return new;
end $$;
revoke all on function actv_payments.mp_attempt_mode() from public,anon,authenticated,service_role;
create trigger actv_mp_attempt_mode before insert on actv_payments.mercadopago_attempts
  for each row execute function actv_payments.mp_attempt_mode();

-- Reconnect an already bound live seller even while new sales are disabled.
-- Sandbox onboarding and owner/generation checks are unchanged.

CREATE OR REPLACE FUNCTION public.actv_mp_oauth_begin(p_operator uuid, p_event_id uuid, p_live_mode boolean, p_state_hash text, p_browser_hash text, p_verifier_ciphertext text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_organizer uuid; v_generation uuid:=gen_random_uuid();
begin
  select e.organizer_id into v_organizer from actv_payments.events e
    join actv_payments.organizers o on o.id=e.organizer_id
    where e.event_id=p_event_id and e.live_mode=p_live_mode
      and ((not e.live_mode and e.online_provider='mercadopago') or
        (e.live_mode and exists(select from actv_payments.mercadopago_accounts linked
          where linked.organizer_id=e.organizer_id and linked.live_mode)))
      and actv_payments.is_payment_owner(p_operator,e.organizer_id) for share of e;
  if v_organizer is null then raise exception 'Organizador no autorizado' using errcode='42501'; end if;
  perform actv_payments.require_payment_owner(p_operator,v_organizer);
  update actv_payments.organizers set mp_link_event=p_event_id,mercadopago_oauth_generation=v_generation where id=v_organizer;
  delete from actv_payments.mercadopago_oauth_states where expires_at <= now();
  delete from actv_payments.mercadopago_oauth_states where organizer_id=v_organizer and live_mode=p_live_mode;
  insert into actv_payments.mercadopago_oauth_states
    (state_hash,browser_hash,organizer_id,event_id,operator_id,generation,live_mode,verifier_ciphertext)
    values(p_state_hash,p_browser_hash,v_organizer,p_event_id,p_operator,v_generation,p_live_mode,p_verifier_ciphertext);
end $function$;

CREATE OR REPLACE FUNCTION public.actv_mp_oauth_consume(p_state_hash text, p_browser_hash text, p_live_mode boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_state actv_payments.mercadopago_oauth_states;
begin
  delete from actv_payments.mercadopago_oauth_states
    where state_hash=p_state_hash and browser_hash=p_browser_hash and live_mode=p_live_mode and expires_at>now()
    returning * into v_state;
  if v_state.state_hash is null then return null; end if;
  -- Revoked membership or a changed provider invalidates an outstanding link.
  if not exists (select 1 from actv_payments.events e join actv_payments.organizers o on o.id=e.organizer_id
      where e.event_id=v_state.event_id and e.organizer_id=v_state.organizer_id and e.live_mode=v_state.live_mode
      and ((not e.live_mode and e.online_provider='mercadopago') or
        (e.live_mode and exists(select from actv_payments.mercadopago_accounts linked
          where linked.organizer_id=e.organizer_id and linked.live_mode)))
      and o.mp_link_event=e.event_id and o.mercadopago_oauth_generation=v_state.generation
      and actv_payments.is_payment_owner(v_state.operator_id,v_state.organizer_id)) then return null; end if;
  return jsonb_build_object('organizer_id',v_state.organizer_id,'event_id',v_state.event_id,
    'operator_id',v_state.operator_id,'generation',v_state.generation,'live_mode',v_state.live_mode,'verifier_ciphertext',v_state.verifier_ciphertext);
end $function$;

CREATE OR REPLACE FUNCTION public.actv_mp_oauth_save(p_operator uuid, p_event_id uuid, p_organizer uuid, p_generation uuid, p_live_mode boolean, p_collector text, p_public_key text, p_access text, p_refresh text, p_expires_at timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform from actv_payments.events where event_id=p_event_id for share;
  perform 1 from actv_payments.events e join actv_payments.organizers o on o.id=e.organizer_id
      where e.event_id=p_event_id and e.organizer_id=p_organizer and e.live_mode=p_live_mode
      and o.mp_link_event=e.event_id and o.mercadopago_oauth_generation=p_generation
      and ((not e.live_mode and e.online_provider='mercadopago') or
        (e.live_mode and exists(select from actv_payments.mercadopago_accounts linked
          where linked.organizer_id=e.organizer_id and linked.live_mode and linked.collector_id=p_collector))) and actv_payments.is_payment_owner(p_operator,p_organizer)
      for update of o;
  if not found or p_expires_at <= now()+interval '5 minutes' then
    raise exception 'Conexión no autorizada o vencida' using errcode='42501'; end if;
  perform actv_payments.require_payment_owner(p_operator,p_organizer);
  update actv_payments.organizers set mp_link_event=null,mercadopago_oauth_generation=null where id=p_organizer;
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
end $function$;

-- Provider release is separate from an independently matched bank deposit.
create table actv_payments.mp_settlements(
  order_id uuid primary key, live_mode boolean not null,
  foreign key (order_id,live_mode) references actv_payments.orders(id,live_mode),
  check_after timestamptz, lease uuid, checked_at timestamptz,
  status text not null default 'pending' check(status in ('pending','review','released','adjusted')),
  platform_fee bigint check(platform_fee>=0), provider_fee bigint check(provider_fee>=0),
  net bigint check(net>=0), release_date timestamptz
);
alter table actv_payments.mp_settlements enable row level security;
revoke all on actv_payments.mp_settlements from public,anon,authenticated,service_role;
create index actv_mp_release_due on actv_payments.mp_settlements(live_mode,check_after,order_id) where check_after is not null;

create function actv_payments.mp_schedule_release() returns trigger language plpgsql set search_path='' as $$
begin
  insert into actv_payments.mp_settlements(order_id,live_mode,check_after) values(new.id,new.live_mode,now())
    on conflict(order_id) do update set lease=null,check_after=now(),status='pending',checked_at=null,
      platform_fee=null,provider_fee=null,net=null,release_date=null;
  return new;
end $$;
revoke all on function actv_payments.mp_schedule_release() from public,anon,authenticated,service_role;
create trigger actv_mp_release after update of mercadopago_payment_id,mercadopago_refunded,mercadopago_disputed on actv_payments.orders
  for each row when (new.mercadopago_direct and new.mercadopago_payment_id is not null and
    (old.mercadopago_payment_id is distinct from new.mercadopago_payment_id or
     old.mercadopago_refunded is distinct from new.mercadopago_refunded or
     old.mercadopago_disputed is distinct from new.mercadopago_disputed))
  execute function actv_payments.mp_schedule_release();
insert into actv_payments.mp_settlements(order_id,live_mode,check_after)
  select o.id,o.live_mode,now() from actv_payments.orders o join actv_payments.captures c
    on c.order_id=o.id and c.live_mode=o.live_mode and c.provider_payment_id=o.mercadopago_payment_id
  where o.mercadopago_direct;

create function public.actv_claim_mp_settlement(p_live_mode boolean) returns jsonb
language sql security definer set search_path='' as $$
  with candidate as (
    select s.order_id,o.mercadopago_payment_id payment_id,o.mercadopago_collector_id collector,a.id attempt_id,
      o.amount, o.application_fee_amount expected
    from actv_payments.mp_settlements s join actv_payments.orders o on s.order_id=o.id
    join actv_payments.captures c on c.order_id=o.id and c.live_mode=s.live_mode and c.amount=o.amount
      and c.provider_payment_id=o.mercadopago_payment_id and c.currency=o.currency
    join actv_payments.mercadopago_attempts a on a.order_id=o.id and a.payment_id=c.provider_payment_id
    where s.live_mode=p_live_mode and s.check_after<=now() and o.mercadopago_direct and lower(o.currency)='mxn'
    order by s.check_after,s.order_id limit 1 for update of s skip locked
  )
  update actv_payments.mp_settlements s set lease=gen_random_uuid(),check_after=now()+interval '5 minutes'
  from candidate j where s.order_id=j.order_id returning to_jsonb(j)||jsonb_build_object('lease',s.lease,'live_mode',s.live_mode);
$$;

create function public.actv_finish_mp_settlement(p_live_mode boolean,p_order uuid,p_lease uuid,p_observation jsonb)
returns text language plpgsql security definer set search_path='' as $$
declare
  o actv_payments.orders;
  platform bigint:=(p_observation->>'platform')::bigint;
  processor bigint:=(p_observation->>'processor')::bigint;
  received bigint:=(p_observation->>'net')::bigint;
  released timestamptz:=(p_observation->>'release')::timestamptz;
  outcome text;
begin
  select * into strict o from actv_payments.orders where id=p_order and live_mode=p_live_mode and mercadopago_direct;
  if o.mercadopago_payment_id is null or o.mercadopago_payment_id is distinct from p_observation->>'payment_id'
    or o.mercadopago_collector_id is distinct from p_observation->>'collector'
    or o.amount is distinct from (p_observation->>'amount')::bigint or p_live_mode is distinct from (p_observation->>'live_mode')::boolean
    or p_observation->>'currency' is distinct from 'MXN' then raise exception 'Payment identity mismatch'; end if;
  outcome:=case
    when o.mercadopago_refunded>0 or o.mercadopago_disputed or p_observation->>'adjusted'='true' then 'adjusted'
    when platform is distinct from o.application_fee_amount or processor is null or received is null
      or o.amount-platform-processor<>received or p_observation->>'approved' is distinct from 'true' then 'review'
    when p_observation->>'status'='released' and isfinite(released) and released<=now() then 'released'
    when p_observation->>'status'='pending' then 'pending'
    else 'review' end;
  update actv_payments.mp_settlements set status=outcome,checked_at=now(),lease=null,platform_fee=platform,
    provider_fee=processor,net=received,release_date=released,check_after=case
      when outcome='released' then null
      when outcome='pending' then least(now()+interval '12 hours',greatest(now()+interval '1 hour',released))
      else now()+interval '24 hours' end
    where order_id=p_order and live_mode=p_live_mode and lease=p_lease and check_after>clock_timestamp();
  if not found then raise exception 'Settlement claim expired'; end if;
  return outcome;
end $$;
revoke all on function public.actv_claim_mp_settlement(boolean), public.actv_finish_mp_settlement(boolean,uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.actv_claim_mp_settlement(boolean), public.actv_finish_mp_settlement(boolean,uuid,uuid,jsonb)
  to service_role;

CREATE OR REPLACE FUNCTION public.actv_admin_mp_reconciliation(p_operator uuid, p_live_mode boolean, p_order uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb;
begin
  if not actv_payments.is_manager(p_operator) then raise exception 'No autorizado' using errcode='42501'; end if;
  select jsonb_agg(to_jsonb(detail) order by detail.historical_only,detail.created_at desc,detail.id desc) into result
  from (
    select (o.state='closed' and a.state='rejected' and a.payment_id is not null and r.attempt_id is null) as historical_only,
      case when s.checked_at is not null then jsonb_build_object('status',s.status,'platform',s.platform_fee,
        'processor',s.provider_fee,'net',s.net,'checked_at',s.checked_at,'release_date',s.release_date) end as settlement,
      a.id,a.payment_id,a.created_at,a.last_lookup_error,a.retry_after,a.state,
      o.expires_at<=now() as expired,
      (r.attempt_id is not null and r.resolved_at is null) as resolution_pending,
      (a.payment_id is not null and a.payment_id=o.mercadopago_payment_id and (o.application_fee_amount<>0 or a.fee_observed is not null) and a.fee_observed is distinct from o.application_fee_amount) as fee_attention,
      a.submission_observed_at,a.submission_outcome,a.submission_http_status,
      a.submission_provider_error,a.submission_cause_codes,
      (a.payment_id is distinct from o.mercadopago_payment_id and o.mercadopago_payment_id is not null
        and a.payment_id is not null and a.state in ('captured','reversed')) as additional_charge,
      (a.payment_id<>o.mercadopago_payment_id and coalesce(d.status,'requested')<>'succeeded'
        and (a.state='captured' or d.id is not null)
        and exists(select 1 from public.inscripciones i join actv_payments.items x on x.id=i.actv_order_item_id
          where x.order_id=o.id)) as duplicate_refundable,
      o.amount as duplicate_amount,d.status as duplicate_refund_status,d.provider_refund_id as duplicate_refund_id
    from actv_payments.mercadopago_attempts a join actv_payments.orders o on o.id=a.order_id
    left join actv_payments.mp_settlements s on s.order_id=o.id and a.payment_id=o.mercadopago_payment_id
    left join actv_payments.mp_duplicate_refunds d on d.attempt_id=a.id
    left join actv_payments.mp_expired_attempt_resolution r on r.attempt_id=a.id
    where o.id=p_order and o.live_mode=p_live_mode and o.mercadopago_direct
      and (s.checked_at is not null or a.last_lookup_error is not null or (a.submission_outcome is not null
        and a.submission_outcome<>'payment_received' and a.state in ('processing','rejected')) or (
        o.mercadopago_payment_id is not null and a.payment_id<>o.mercadopago_payment_id
        and a.state in ('captured','reversed')) or ((
        (o.state='closed' and a.state='rejected' and a.payment_id is not null and r.attempt_id is null) or
        (r.attempt_id is not null and r.resolved_at is null) or
        (o.state='pending' and o.expires_at<=now() and a.state in ('processing','action_required','rejected')) or
        (a.payment_id is not null and a.payment_id=o.mercadopago_payment_id and (o.application_fee_amount<>0 or a.fee_observed is not null) and a.fee_observed is distinct from o.application_fee_amount))))
    order by (o.state='closed' and a.state='rejected' and a.payment_id is not null and r.attempt_id is null),a.created_at desc,a.id desc limit 20
  ) detail;
  return coalesce(result,'[]'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION public.actv_admin_begin_refund(p_operator uuid, p_live_mode boolean, p_order uuid, p_reason text, p_refund_application_fee boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o actv_payments.orders; r actv_payments.refund_requests; detail jsonb;
begin
  perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
  if not actv_payments.is_manager(p_operator) then raise exception 'No autorizado' using errcode='42501'; end if;
  select * into strict o from actv_payments.orders where id=p_order and live_mode=p_live_mode for update;
  if exists(select 1 from actv_payments.participant_refund_requests where order_id=p_order and status not in ('failed','canceled'))
    then raise exception 'Reembolso por participante reservado' using errcode='23514'; end if;
  if o.payment_provider<>'mercadopago' then
    return public.actv_admin_begin_refund_legacy(p_operator,p_live_mode,p_order,p_reason,p_refund_application_fee);
  end if;
  detail:=public.actv_admin_payment(p_operator,p_live_mode,p_order);
  if (o.live_mode and not o.mercadopago_direct) or p_reason is distinct from 'late_payment' or p_refund_application_fee is distinct from false
    or detail->>'mp_attempt' is null or detail->>'mp_collector' is null
    or o.mercadopago_disputed or not (detail->>'late_capture')::boolean
    then raise exception 'Orden no apta para reembolso con Mercado Pago' using errcode='23514'; end if;
  select * into r from actv_payments.refund_requests where order_id=p_order;
  if found then return detail; end if;
  if o.state<>'review' or o.mercadopago_refunded<>0 then
    raise exception 'Orden no apta para reembolso con Mercado Pago' using errcode='23514'; end if;
  insert into actv_payments.refund_requests(order_id,requested_by,reason,refund_application_fee)
    values(p_order,p_operator,p_reason,false);
  return public.actv_admin_payment(p_operator,p_live_mode,p_order);
end $function$;

-- Legacy RPCs remain sandbox-only. Mode is supplied by Edge, never by the buyer.

CREATE OR REPLACE FUNCTION actv_payments.actv_record_mp_scoped_refund_mode(p_live_mode boolean, p_request uuid, p_attempt uuid, p_refund text, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a actv_payments.mercadopago_attempts; o actv_payments.orders; v_amount bigint; v_status text; cumulative bigint;
begin
 perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
 select * into strict a from actv_payments.mercadopago_attempts where id=p_attempt;
 select * into strict o from actv_payments.orders where id=a.order_id for update;
 if o.live_mode is distinct from p_live_mode or not o.mercadopago_direct or a.payment_id is null or o.mercadopago_payment_id is null
   or p_refund is null or p_refund !~ '^[1-9][0-9]{0,18}$'
   or p_status is null or p_status not in ('pending','succeeded') then raise check_violation; end if;
 if a.payment_id<>o.mercadopago_payment_id then
   update actv_payments.mp_duplicate_refunds set provider_refund_id=p_refund,
     status=case when status='succeeded' then status else p_status end
     where id=p_request and attempt_id=a.id and (provider_refund_id is null or provider_refund_id=p_refund)
     returning o.amount,status into strict v_amount,v_status;
 else
   update actv_payments.participant_refund_requests set provider_refund_id=p_refund,
     observed_at=now(),status=case when status='succeeded' then status else p_status end
     where id=p_request and order_id=o.id and status not in ('canceled','failed') and (provider_refund_id is null or provider_refund_id=p_refund)
     returning amount,status into strict v_amount,v_status;
   select coalesce(sum(amount),0) into cumulative from actv_payments.participant_refund_requests
     where order_id=o.id and status='succeeded' and provider_refund_id is not null;
   if v_status='succeeded' then
     perform public.actv_apply_mp_direct_mode(p_live_mode,a.id,a.payment_id,'reversed',cumulative,null,null);
   end if;
 end if;
 return jsonb_build_object('id',p_request,'refund',p_refund,'status',v_status,'amount',v_amount);
end $function$;
revoke all on function actv_payments.actv_record_mp_scoped_refund_mode(boolean, uuid, uuid, text, text) from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION actv_payments.actv_record_mp_scoped_refund(p_request uuid, p_attempt uuid, p_refund text, p_status text)
 RETURNS jsonb
 language sql set search_path='' as $$
  select actv_payments.actv_record_mp_scoped_refund_mode(false,p_request,p_attempt,p_refund,p_status);
$$;

CREATE OR REPLACE FUNCTION public.actv_apply_mp_direct_mode(p_live_mode boolean, p_attempt_id uuid, p_payment_id text, p_state text, p_refunded bigint, p_fee bigint, p_notice_version bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_order actv_payments.orders; v_attempt actv_payments.mercadopago_attempts;
begin
  select * into strict v_order from actv_payments.orders where id=(select order_id from actv_payments.mercadopago_attempts
    where id=p_attempt_id) for update;
  select * into strict v_attempt from actv_payments.mercadopago_attempts where id=p_attempt_id for update;
  if v_order.live_mode is distinct from p_live_mode or not v_order.mercadopago_direct or p_payment_id is null or p_state is null
    or p_state not in ('processing','action_required','rejected','captured','reversed','disputed')
    or (v_attempt.payment_id is not null and v_attempt.payment_id<>p_payment_id)
    or p_refunded is null or p_refunded<0 or p_refunded>v_order.amount then
    raise exception 'Pago incompatible' using errcode='23514'; end if;
  if v_attempt.state in ('rejected','captured','reversed') and p_state in ('processing','action_required','rejected') then
    update actv_payments.mercadopago_attempts set notice_payment_id=null
      where id=p_attempt_id and notice_version=p_notice_version;
    return actv_payments.mp_direct_order(v_order.id); end if;
  update actv_payments.mercadopago_attempts set payment_id=p_payment_id,
    state=case when state='reversed' or p_state in ('reversed','disputed') then 'reversed' else p_state end,
    fee_observed=coalesce(p_fee,fee_observed),
    challenge_url=case when p_state not in ('processing','action_required') then null else challenge_url end,
    challenge_request=case when p_state not in ('processing','action_required') then null else challenge_request end,
    notice_payment_id=case when notice_version=p_notice_version then null else notice_payment_id end
    where id=p_attempt_id;
  if p_state in ('captured','reversed','disputed') then
    if v_order.mercadopago_payment_id is not null and v_order.mercadopago_payment_id<>p_payment_id then
      -- Retain the additional capture on its attempt for reconciliation. Never issue again.
      return actv_payments.mp_direct_order(v_order.id);
    end if;
    if p_refunded>v_order.mercadopago_refunded then
      insert into actv_payments.mercadopago_refund_movements(order_id,amount,cumulative_amount)
        values(v_order.id,p_refunded-v_order.mercadopago_refunded,p_refunded);
    end if;
    update actv_payments.orders set mercadopago_payment_id=p_payment_id,
      mercadopago_refunded=greatest(mercadopago_refunded,p_refunded),
      mercadopago_disputed=mercadopago_disputed or p_state='disputed' where id=v_order.id;
    insert into actv_payments.captures(order_id,live_mode,provider_payment_id,amount,currency)
      values(v_order.id,v_order.live_mode,p_payment_id,v_order.amount,v_order.currency) on conflict(order_id) do nothing;
    if p_state in ('reversed','disputed') then
      perform actv_payments.refresh_eligibility(v_order.id);
    else
      -- issue returns the final order_json including mercadopago_direct.
      -- Do not repeat the participant and registration projections.
      return actv_payments.issue(v_order.id);
    end if;
  end if;
  return actv_payments.mp_direct_order(v_order.id);
end $function$;
revoke all on function public.actv_apply_mp_direct_mode(boolean, uuid, text, text, bigint, bigint, bigint) from public,anon,authenticated,service_role;
grant execute on function public.actv_apply_mp_direct_mode(boolean, uuid, text, text, bigint, bigint, bigint) to service_role;

CREATE OR REPLACE FUNCTION public.actv_apply_mp_direct(p_attempt_id uuid, p_payment_id text, p_state text, p_refunded bigint, p_fee bigint, p_notice_version bigint)
 RETURNS jsonb
 language sql security definer set search_path='' as $$
  select public.actv_apply_mp_direct_mode(false,p_attempt_id,p_payment_id,p_state,p_refunded,p_fee,p_notice_version);
$$;

CREATE OR REPLACE FUNCTION public.actv_queue_mp_chargeback_mode(p_live_mode boolean, p_case text, p_payment text, p_collector text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into actv_payments.mercadopago_chargebacks(live_mode,case_id,payment_hint,collector_hint)
  values(p_live_mode,p_case,p_payment,p_collector)
  on conflict(live_mode,case_id) do update set
    payment_hint=coalesce(excluded.payment_hint,mercadopago_chargebacks.payment_hint),
    collector_hint=coalesce(excluded.collector_hint,mercadopago_chargebacks.collector_hint),
    version=mercadopago_chargebacks.version+1,check_after=clock_timestamp(),attempts=0,last_error=null;
$function$;
revoke all on function public.actv_queue_mp_chargeback_mode(boolean, text, text, text) from public,anon,authenticated,service_role;
grant execute on function public.actv_queue_mp_chargeback_mode(boolean, text, text, text) to service_role;

CREATE OR REPLACE FUNCTION public.actv_queue_mp_chargeback(p_case text, p_payment text, p_collector text)
 RETURNS void
 language sql security definer set search_path='' as $$
  select public.actv_queue_mp_chargeback_mode(false,p_case,p_payment,p_collector);
$$;

CREATE OR REPLACE FUNCTION public.actv_claim_mp_chargeback_mode(p_live_mode boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare job actv_payments.mercadopago_chargebacks; binding uuid; sole_collector text;
begin
  select * into job from actv_payments.mercadopago_chargebacks
    where live_mode=p_live_mode and check_after<=clock_timestamp() order by check_after,case_id limit 1 for update skip locked;
  if not found then return null; end if;
  update actv_payments.mercadopago_chargebacks
    set attempts=least(job.attempts+1,15),
      check_after=clock_timestamp()+make_interval(mins=>least(240,2*(1<<least(job.attempts,7))))
    where live_mode=p_live_mode and case_id=job.case_id returning * into job;

  if job.verified_collector is null and job.collector_hint is null and job.payment_hint is null then
    select case when count(distinct c.collector_id)=1 then min(c.collector_id) end into sole_collector
      from actv_payments.mercadopago_credentials c
      join actv_payments.mercadopago_accounts a using (organizer_id,live_mode,collector_id)
      where c.live_mode=p_live_mode and not c.needs_reauthorization and a.ready;
  end if;
  -- The notification hints choose OAuth credentials. They never select which orders to hold.
  select o.id into binding from actv_payments.orders o
    join actv_payments.mercadopago_attempts a on a.order_id=o.id and a.payment_id=o.mercadopago_payment_id
    join actv_payments.mercadopago_credentials c on c.organizer_id=o.organizer_id
      and c.live_mode=o.live_mode and c.collector_id=o.mercadopago_collector_id
    where o.mercadopago_direct and o.live_mode=p_live_mode and not c.needs_reauthorization
      and (case when job.verified_collector is not null then c.collector_id=job.verified_collector
        when job.collector_hint is not null then c.collector_id=job.collector_hint
        when job.payment_hint is not null then a.payment_id=job.payment_hint
        else c.collector_id=sole_collector end)
    order by (a.payment_id=job.payment_hint) desc nulls last,o.created_at desc limit 1;
  return jsonb_build_object('case_id',job.case_id,'version',job.version,'lease',job.check_after,'order_id',binding);
end $function$;
revoke all on function public.actv_claim_mp_chargeback_mode(boolean) from public,anon,authenticated,service_role;
grant execute on function public.actv_claim_mp_chargeback_mode(boolean) to service_role;

CREATE OR REPLACE FUNCTION public.actv_claim_mp_chargeback()
 RETURNS jsonb
 language sql security definer set search_path='' as $$
  select public.actv_claim_mp_chargeback_mode(false);
$$;

CREATE OR REPLACE FUNCTION public.actv_note_mp_chargeback_mode(p_live_mode boolean, p_case text, p_version bigint, p_lease timestamp with time zone, p_error text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  update actv_payments.mercadopago_chargebacks set last_error=left(p_error,80)
    where live_mode=p_live_mode and case_id=p_case and version=p_version and check_after=p_lease;
$function$;
revoke all on function public.actv_note_mp_chargeback_mode(boolean, text, bigint, timestamp with time zone, text) from public,anon,authenticated,service_role;
grant execute on function public.actv_note_mp_chargeback_mode(boolean, text, bigint, timestamp with time zone, text) to service_role;

CREATE OR REPLACE FUNCTION public.actv_note_mp_chargeback(p_case text, p_version bigint, p_lease timestamp with time zone, p_error text)
 RETURNS void
 language sql security definer set search_path='' as $$
  select public.actv_note_mp_chargeback_mode(false,p_case,p_version,p_lease,p_error);
$$;

CREATE OR REPLACE FUNCTION public.actv_defer_mp_chargeback_mode(p_live_mode boolean, p_case text, p_version bigint, p_lease timestamp with time zone, p_error text, p_wait integer)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  update actv_payments.mercadopago_chargebacks set last_error=left(p_error,80),
    check_after=greatest(check_after,clock_timestamp()+make_interval(secs=>least(3600,greatest(1,p_wait))))
    where live_mode=p_live_mode and case_id=p_case and version=p_version and check_after=p_lease
$function$;
revoke all on function public.actv_defer_mp_chargeback_mode(boolean, text, bigint, timestamp with time zone, text, integer) from public,anon,authenticated,service_role;
grant execute on function public.actv_defer_mp_chargeback_mode(boolean, text, bigint, timestamp with time zone, text, integer) to service_role;

CREATE OR REPLACE FUNCTION public.actv_defer_mp_chargeback(p_case text, p_version bigint, p_lease timestamp with time zone, p_error text, p_wait integer)
 RETURNS void
 language sql security definer set search_path='' as $$
  select public.actv_defer_mp_chargeback_mode(false,p_case,p_version,p_lease,p_error,p_wait);
$$;

CREATE OR REPLACE FUNCTION public.actv_apply_mp_chargeback_mode(p_live_mode boolean, p_case text, p_version bigint, p_lease timestamp with time zone, p_collector text, p_payments text[], p_coverage boolean)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare bound record; affected integer:=0;
begin
  perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
  perform 1 from actv_payments.mercadopago_chargebacks
    where live_mode=p_live_mode and case_id=p_case and version=p_version and check_after=p_lease
    and (verified_collector is null or verified_collector=p_collector) for update;
  if not found then return 0; end if;

  for bound in
    select o.id,a.id as attempt_id,a.payment_id
      from actv_payments.orders o
      join actv_payments.mercadopago_attempts a on a.order_id=o.id and a.payment_id=o.mercadopago_payment_id
      join actv_payments.captures c on c.order_id=o.id and c.provider_payment_id=a.payment_id and c.live_mode=p_live_mode
      where o.live_mode=p_live_mode and o.mercadopago_direct and o.mercadopago_collector_id=p_collector
        and a.payment_id=any(p_payments)
      order by o.id for update of o
  loop
    -- Coverage is recorded for review. Only an explicit resolution workflow may clear a hold.
    perform public.actv_apply_mp_direct_mode(p_live_mode,bound.attempt_id,bound.payment_id,'disputed',0,null,null);
    affected:=affected+1;
  end loop;

  if affected>0 then
    update actv_payments.mercadopago_chargebacks
      set check_after='infinity',last_error=null,verified_at=clock_timestamp(),
        verified_collector=p_collector,verified_payments=p_payments,coverage_applied=p_coverage
      where live_mode=p_live_mode and case_id=p_case;
  else
    update actv_payments.mercadopago_chargebacks set last_error='mercadopago_chargeback_without_bound_capture'
      where live_mode=p_live_mode and case_id=p_case;
  end if;
  return affected;
end $function$;
revoke all on function public.actv_apply_mp_chargeback_mode(boolean, text, bigint, timestamp with time zone, text, text[], boolean) from public,anon,authenticated,service_role;
grant execute on function public.actv_apply_mp_chargeback_mode(boolean, text, bigint, timestamp with time zone, text, text[], boolean) to service_role;

CREATE OR REPLACE FUNCTION public.actv_apply_mp_chargeback(p_case text, p_version bigint, p_lease timestamp with time zone, p_collector text, p_payments text[], p_coverage boolean)
 RETURNS integer
 language sql security definer set search_path='' as $$
  select public.actv_apply_mp_chargeback_mode(false,p_case,p_version,p_lease,p_collector,p_payments,p_coverage);
$$;

CREATE OR REPLACE FUNCTION public.actv_close_expired_mp_orders_mode(p_live_mode boolean, p_limit integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_order uuid; v_closed integer:=0;
begin
  if p_limit is null or p_limit not between 1 and 100 then raise check_violation; end if;
  for v_order in
    select o.id from actv_payments.orders o
    where o.live_mode=p_live_mode and o.mercadopago_direct and o.state='pending'
      and o.expires_at<=now()-interval '5 minutes' and o.mercadopago_payment_id is null
      and not exists(select from actv_payments.captures c where c.order_id=o.id)
      and not exists(select from actv_payments.items i join public.inscripciones r on r.actv_order_item_id=i.id where i.order_id=o.id)
      and not exists(select from actv_payments.mercadopago_attempts a where a.order_id=o.id
        and (a.state<>'rejected' or a.notice_payment_id is not null) and not actv_payments.mp_attempt_unsubmitted(a)
        and (a.state='processing' and a.dispatch_claimed_at is not null and a.payment_id is null
          and a.notice_version=0 and a.notice_payment_id is null and a.submission_outcome='card_input_rejected'
          and a.submission_http_status=400 and a.submission_provider_error='bad_request'
          and cardinality(a.submission_cause_codes)=1 and a.submission_cause_codes[1] in
            ('2006','2009','2062','3000','3001','3003','3012','3013','3015','3016')) is not true)
    order by o.expires_at,o.id limit p_limit for update of o skip locked
  loop
    perform from actv_payments.mercadopago_attempts where order_id=v_order order by id for update;
    update actv_payments.mercadopago_attempts a
      set state='rejected',checked_at=clock_timestamp(),retry_after=null,last_lookup_error=null
      where a.order_id=v_order and a.state='processing' and a.dispatch_claimed_at is not null
        and a.payment_id is null and a.notice_version=0 and a.notice_payment_id is null
        and a.submission_outcome='card_input_rejected' and a.submission_http_status=400 and a.submission_provider_error='bad_request'
          and cardinality(a.submission_cause_codes)=1 and a.submission_cause_codes[1] in
            ('2006','2009','2062','3000','3001','3003','3012','3013','3015','3016');
    if public.actv_close_mp_direct(v_order)->>'state'='closed' then v_closed:=v_closed+1; end if;
  end loop;
  return v_closed;
end $function$;
revoke all on function public.actv_close_expired_mp_orders_mode(boolean, integer) from public,anon,authenticated,service_role;
grant execute on function public.actv_close_expired_mp_orders_mode(boolean, integer) to service_role;

CREATE OR REPLACE FUNCTION public.actv_close_expired_mp_orders(p_limit integer)
 RETURNS integer
 language sql security definer set search_path='' as $$
  select public.actv_close_expired_mp_orders_mode(false,p_limit);
$$;

CREATE OR REPLACE FUNCTION public.actv_mp_confirm_foreign_notice_mode(p_live_mode boolean, p_attempt_id uuid, p_payment_id text, p_notice_version bigint)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with verified as (
    update actv_payments.mercadopago_attempts a set notice_payment_id=null,checked_at=null,retry_after=null,
      lookup_failures=0,last_lookup_error=null,
      foreign_notice_verified_through=case when a.foreign_notice_verified_through=p_notice_version-1
        then p_notice_version else a.foreign_notice_verified_through end,
      challenge_url=case when a.dispatch_prepared and a.dispatch_claimed_at is null then null else a.challenge_url end,
      challenge_request=case when a.dispatch_prepared and a.dispatch_claimed_at is null then null else a.challenge_request end
    from actv_payments.orders o where a.id=p_attempt_id and o.id=a.order_id and o.live_mode=p_live_mode and o.mercadopago_direct
      and a.payment_id is null and a.notice_payment_id=p_payment_id and a.notice_version=p_notice_version
    returning a.id
  ) select exists(select 1 from verified)
$function$;
revoke all on function public.actv_mp_confirm_foreign_notice_mode(boolean, uuid, text, bigint) from public,anon,authenticated,service_role;
grant execute on function public.actv_mp_confirm_foreign_notice_mode(boolean, uuid, text, bigint) to service_role;

CREATE OR REPLACE FUNCTION public.actv_mp_confirm_foreign_notice(p_attempt_id uuid, p_payment_id text, p_notice_version bigint)
 RETURNS boolean
 language sql security definer set search_path='' as $$
  select public.actv_mp_confirm_foreign_notice_mode(false,p_attempt_id,p_payment_id,p_notice_version);
$$;

CREATE OR REPLACE FUNCTION public.actv_read_mp_attempt_for_review_mode(p_live_mode boolean, p_operator uuid, p_order uuid, p_attempt uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_result jsonb;
begin
  if not actv_payments.is_manager(p_operator) then raise insufficient_privilege; end if;
  select jsonb_build_object('order_id',o.id,'id',a.id,'collector',o.mercadopago_collector_id,
    'amount',o.amount,'expected_fee',o.application_fee_amount,'created_at',a.created_at,'expires_at',o.expires_at,
    'order_state',o.state,'state',a.state,'payment_id',a.payment_id,'notice_payment_id',a.notice_payment_id,
    'notice_version',a.notice_version,'reference_recovery_payment_id',q.payment_id,
    'has_capture',exists(select from actv_payments.captures c where c.order_id=o.id),
    'resolution_requested',r.attempt_id is not null,'resolution_status',r.provider_status)
    into v_result from actv_payments.orders o join actv_payments.mercadopago_attempts a on a.order_id=o.id
    left join actv_payments.mp_expired_attempt_resolution r on r.attempt_id=a.id
    left join actv_payments.mp_reference_recovery q on q.attempt_id=a.id
    where o.id=p_order and a.id=p_attempt and o.live_mode=p_live_mode and o.channel='online' and o.mercadopago_direct;
  return v_result;
end $function$;
revoke all on function public.actv_read_mp_attempt_for_review_mode(boolean, uuid, uuid, uuid) from public,anon,authenticated,service_role;
grant execute on function public.actv_read_mp_attempt_for_review_mode(boolean, uuid, uuid, uuid) to service_role;

CREATE OR REPLACE FUNCTION public.actv_read_mp_attempt_for_review(p_operator uuid, p_order uuid, p_attempt uuid)
 RETURNS jsonb
 language sql stable security definer set search_path='' as $$
  select public.actv_read_mp_attempt_for_review_mode(false,p_operator,p_order,p_attempt);
$$;

CREATE OR REPLACE FUNCTION public.actv_queue_mp_verified_reference_mode(p_live_mode boolean, p_operator uuid, p_order uuid, p_attempt uuid, p_payment text, p_notice_version bigint, p_reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o actv_payments.orders; a actv_payments.mercadopago_attempts; recovered actv_payments.mp_reference_recovery;
begin
  perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
  if not actv_payments.is_manager(p_operator) then raise insufficient_privilege; end if;
  if p_payment is null or p_payment !~ '^[1-9][0-9]{0,18}$' or p_notice_version is null
    or p_notice_version<0 or p_reason is null or char_length(btrim(p_reason)) not between 3 and 500 then return false; end if;
  select * into o from actv_payments.orders where id=p_order and live_mode=p_live_mode and mercadopago_direct and channel='online' for update;
  if not found then return false; end if;
  select * into a from actv_payments.mercadopago_attempts where id=p_attempt and order_id=o.id for update;
  if not found then return false; end if;
  select * into recovered from actv_payments.mp_reference_recovery where attempt_id=a.id;
  if found then
    if recovered.payment_id<>p_payment then return false; end if;
    if a.payment_id=p_payment or a.notice_payment_id=p_payment then return true; end if;
  end if;
  if a.payment_id is not null or a.notice_payment_id is not null or a.notice_version<>p_notice_version
    or a.state not in ('processing','action_required') then return false; end if;
  if recovered.attempt_id is null then
    insert into actv_payments.mp_reference_recovery(attempt_id,order_id,payment_id,operator_id,reason,notice_version)
      values(a.id,o.id,p_payment,p_operator,btrim(p_reason),a.notice_version+1) on conflict do nothing;
    if not found then return false; end if;
  end if;
  update actv_payments.mercadopago_attempts set notice_payment_id=p_payment,notice_version=notice_version+1,checked_at=null
    where id=a.id;
  return true;
end $function$;
revoke all on function public.actv_queue_mp_verified_reference_mode(boolean, uuid, uuid, uuid, text, bigint, text) from public,anon,authenticated,service_role;
grant execute on function public.actv_queue_mp_verified_reference_mode(boolean, uuid, uuid, uuid, text, bigint, text) to service_role;

CREATE OR REPLACE FUNCTION public.actv_queue_mp_verified_reference(p_operator uuid, p_order uuid, p_attempt uuid, p_payment text, p_notice_version bigint, p_reason text)
 RETURNS boolean
 language sql security definer set search_path='' as $$
  select public.actv_queue_mp_verified_reference_mode(false,p_operator,p_order,p_attempt,p_payment,p_notice_version,p_reason);
$$;

CREATE OR REPLACE FUNCTION public.actv_begin_mp_expired_attempt_resolution_mode(p_live_mode boolean, p_operator uuid, p_order uuid, p_attempt uuid, p_reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o actv_payments.orders; a actv_payments.mercadopago_attempts;
begin
  perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
  if not actv_payments.is_manager(p_operator) then raise insufficient_privilege; end if;
  if length(trim(coalesce(p_reason,''))) not between 3 and 500 then raise check_violation; end if;
  select * into o from actv_payments.orders where id=p_order and live_mode=p_live_mode and mercadopago_direct for update;
  if not found then return false; end if;
  select * into a from actv_payments.mercadopago_attempts where id=p_attempt and order_id=o.id for update;
  if not found then return false; end if;
  if exists(select from actv_payments.mp_expired_attempt_resolution r where r.attempt_id=a.id
    and r.order_id=o.id and r.payment_id=a.payment_id and r.resolved_at is not null) then return false; end if;
  -- A new decision must never be started against a terminal rejection.
  -- Retain the existing recovery path if an authorized request was interrupted.
  if o.state='closed' and a.state='rejected' and not exists(
    select from actv_payments.mp_expired_attempt_resolution r where r.attempt_id=a.id
      and r.order_id=o.id and r.payment_id=a.payment_id) then return false; end if;
  if o.state not in ('pending','closed') or o.expires_at>now() or a.payment_id is null
    or a.state not in ('processing','action_required','rejected') or a.notice_payment_id is not null
    or o.mercadopago_payment_id is not null
    or exists(select from actv_payments.captures c where c.order_id=o.id)
    or exists(select from actv_payments.items i join public.inscripciones r on r.actv_order_item_id=i.id where i.order_id=o.id)
    then return false; end if;
  insert into actv_payments.mp_expired_attempt_resolution(attempt_id,order_id,payment_id,operator_id,reason)
    values(a.id,o.id,a.payment_id,p_operator,trim(p_reason)) on conflict(attempt_id) do nothing;
  return exists(select from actv_payments.mp_expired_attempt_resolution r where r.attempt_id=a.id
    and r.order_id=o.id and r.payment_id=a.payment_id);
end $function$;
revoke all on function public.actv_begin_mp_expired_attempt_resolution_mode(boolean, uuid, uuid, uuid, text) from public,anon,authenticated,service_role;
grant execute on function public.actv_begin_mp_expired_attempt_resolution_mode(boolean, uuid, uuid, uuid, text) to service_role;

CREATE OR REPLACE FUNCTION public.actv_begin_mp_expired_attempt_resolution(p_operator uuid, p_order uuid, p_attempt uuid, p_reason text)
 RETURNS boolean
 language sql security definer set search_path='' as $$
  select public.actv_begin_mp_expired_attempt_resolution_mode(false,p_operator,p_order,p_attempt,p_reason);
$$;

CREATE OR REPLACE FUNCTION public.actv_finish_mp_expired_attempt_resolution_mode(p_live_mode boolean, p_operator uuid, p_order uuid, p_attempt uuid, p_payment text, p_status text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o actv_payments.orders; a actv_payments.mercadopago_attempts;
begin
  perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
  if not actv_payments.is_manager(p_operator) then raise insufficient_privilege; end if;
  if p_status is null or p_status not in ('cancelled','rejected') then raise check_violation; end if;
  select * into o from actv_payments.orders where id=p_order and live_mode=p_live_mode and mercadopago_direct for update;
  if not found then return false; end if;
  select * into a from actv_payments.mercadopago_attempts where id=p_attempt and order_id=o.id for update;
  if not found or a.payment_id is distinct from p_payment then return false; end if;
  if exists(select from actv_payments.mp_expired_attempt_resolution r where r.attempt_id=a.id and r.order_id=o.id
    and r.payment_id=p_payment and r.resolved_at is not null) then return true; end if;
  if not exists(select from actv_payments.mp_expired_attempt_resolution r where r.attempt_id=a.id and r.order_id=o.id
    and r.payment_id=p_payment) or o.state not in ('pending','closed') or o.expires_at>now()
    or a.state not in ('processing','action_required','rejected') or a.notice_payment_id is not null
    or o.mercadopago_payment_id is not null
    or exists(select from actv_payments.captures c where c.order_id=o.id)
    or exists(select from actv_payments.items i join public.inscripciones r on r.actv_order_item_id=i.id where i.order_id=o.id)
    then return false; end if;
  perform public.actv_apply_mp_direct_mode(p_live_mode,a.id,p_payment,'rejected',0,null,a.notice_version);
  if public.actv_close_mp_direct(o.id)->>'state' is distinct from 'closed' then return false; end if;
  update actv_payments.mp_expired_attempt_resolution set resolved_at=clock_timestamp(),resolved_by=p_operator,provider_status=p_status
    where attempt_id=a.id and resolved_at is null;
  return true;
end $function$;
revoke all on function public.actv_finish_mp_expired_attempt_resolution_mode(boolean, uuid, uuid, uuid, text, text) from public,anon,authenticated,service_role;
grant execute on function public.actv_finish_mp_expired_attempt_resolution_mode(boolean, uuid, uuid, uuid, text, text) to service_role;

CREATE OR REPLACE FUNCTION public.actv_finish_mp_expired_attempt_resolution(p_operator uuid, p_order uuid, p_attempt uuid, p_payment text, p_status text)
 RETURNS boolean
 language sql security definer set search_path='' as $$
  select public.actv_finish_mp_expired_attempt_resolution_mode(false,p_operator,p_order,p_attempt,p_payment,p_status);
$$;

CREATE OR REPLACE FUNCTION public.actv_read_mp_payer_rejection_mode(p_live_mode boolean, p_operator uuid, p_order uuid, p_attempt uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('collector',o.mercadopago_collector_id,'attempt_id',a.id,'created_at',a.created_at)
  from actv_payments.orders o join actv_payments.mercadopago_attempts a on a.order_id=o.id
  where actv_payments.is_manager(p_operator) and o.id=p_order and a.id=p_attempt
    and o.live_mode=p_live_mode and o.mercadopago_direct and o.state='pending'
    and a.state='processing' and a.payment_id is null and a.notice_payment_id is null and a.notice_version=0
    and a.submission_outcome='provider_response_error' and a.submission_http_status=400
    and a.submission_provider_error='bad_request' and a.submission_cause_codes=array['4050']::text[]
    and not exists(select 1 from actv_payments.captures c where c.order_id=o.id)
$function$;
revoke all on function public.actv_read_mp_payer_rejection_mode(boolean, uuid, uuid, uuid) from public,anon,authenticated,service_role;
grant execute on function public.actv_read_mp_payer_rejection_mode(boolean, uuid, uuid, uuid) to service_role;

CREATE OR REPLACE FUNCTION public.actv_read_mp_payer_rejection(p_operator uuid, p_order uuid, p_attempt uuid)
 RETURNS jsonb
 language sql stable security definer set search_path='' as $$
  select public.actv_read_mp_payer_rejection_mode(false,p_operator,p_order,p_attempt);
$$;

CREATE OR REPLACE FUNCTION public.actv_resolve_mp_payer_rejection_mode(p_live_mode boolean, p_operator uuid, p_order uuid, p_attempt uuid, p_reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not actv_payments.is_manager(p_operator) then raise insufficient_privilege; end if;
  if length(trim(coalesce(p_reason,''))) not between 3 and 500 then raise check_violation; end if;
  perform 1 from actv_payments.orders where id=p_order for update;
  if public.actv_read_mp_payer_rejection_mode(p_live_mode,p_operator,p_order,p_attempt) is null then return false; end if;
  if not public.actv_reject_mp_submission(p_attempt,p_live_mode) then return false; end if;
  perform public.actv_close_mp_direct(p_order);
  if exists(select 1 from actv_payments.orders where id=p_order and state='closed') then
    insert into actv_payments.mp_payer_rejection_resolution(attempt_id,operator_id,reason)
      values(p_attempt,p_operator,trim(p_reason));
    return true;
  end if;
  raise check_violation;
end $function$;
revoke all on function public.actv_resolve_mp_payer_rejection_mode(boolean, uuid, uuid, uuid, text) from public,anon,authenticated,service_role;
grant execute on function public.actv_resolve_mp_payer_rejection_mode(boolean, uuid, uuid, uuid, text) to service_role;

CREATE OR REPLACE FUNCTION public.actv_resolve_mp_payer_rejection(p_operator uuid, p_order uuid, p_attempt uuid, p_reason text)
 RETURNS boolean
 language sql security definer set search_path='' as $$
  select public.actv_resolve_mp_payer_rejection_mode(false,p_operator,p_order,p_attempt,p_reason);
$$;

CREATE OR REPLACE FUNCTION public.actv_admin_record_mp_refund_mode(p_live_mode boolean, p_operator uuid, p_order uuid, p_request uuid, p_refund text, p_payment text, p_status text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o actv_payments.orders; r actv_payments.refund_requests; attempt uuid;
begin
  if not actv_payments.is_manager(p_operator) then raise exception 'No autorizado' using errcode='42501'; end if;
  select * into strict o from actv_payments.orders where id=p_order and live_mode=p_live_mode and mercadopago_direct for update;
  select * into strict r from actv_payments.refund_requests where id=p_request and order_id=p_order;
  select id into strict attempt from actv_payments.mercadopago_attempts where order_id=o.id and payment_id=o.mercadopago_payment_id;
  if p_payment is distinct from o.mercadopago_payment_id or p_refund is null or p_refund !~ '^[1-9][0-9]{0,18}$'
    or (r.provider_refund_id is not null and r.provider_refund_id<>p_refund)
    or p_status is null or p_status not in ('succeeded','pending') or r.reason<>'late_payment' then
    raise exception 'Reembolso incompatible' using errcode='23514'; end if;
  if p_status='succeeded' then
    perform public.actv_apply_mp_direct_mode(p_live_mode,attempt,p_payment,'reversed',o.amount,null,null);
  end if;
  update actv_payments.refund_requests
    set provider_refund_id=p_refund,
      provider_status=case when provider_status='succeeded' then provider_status else p_status end,
      observed_at=now()
    where id=p_request returning provider_status into p_status;
  return p_status;
end $function$;
revoke all on function public.actv_admin_record_mp_refund_mode(boolean, uuid, uuid, uuid, text, text, text) from public,anon,authenticated,service_role;
grant execute on function public.actv_admin_record_mp_refund_mode(boolean, uuid, uuid, uuid, text, text, text) to service_role;

CREATE OR REPLACE FUNCTION public.actv_admin_record_mp_refund(p_operator uuid, p_order uuid, p_request uuid, p_refund text, p_payment text, p_status text)
 RETURNS text
 language sql security definer set search_path='' as $$
  select public.actv_admin_record_mp_refund_mode(false,p_operator,p_order,p_request,p_refund,p_payment,p_status);
$$;

CREATE OR REPLACE FUNCTION public.actv_begin_mp_scoped_refund_mode(p_live_mode boolean, p_operator uuid, p_order uuid, p_request uuid, p_items uuid[], p_reason text, p_scoped boolean, p_duplicate uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o actv_payments.orders; a actv_payments.mercadopago_attempts; d actv_payments.mp_duplicate_refunds;
 r actv_payments.participant_refund_requests; c actv_payments.captures; ids uuid[]; total bigint; n integer; result jsonb;
begin
 if not actv_payments.is_manager(p_operator) then raise insufficient_privilege; end if;
 perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
 select * into strict o from actv_payments.orders where id=p_order for update;
 select * into strict c from actv_payments.captures where order_id=o.id;
 if o.live_mode is distinct from p_live_mode or not o.mercadopago_direct or o.currency<>'mxn' or o.channel<>'online'
   or (c.live_mode,c.provider_payment_id,c.amount,c.currency) is distinct from
       (o.live_mode,o.mercadopago_payment_id,o.amount,o.currency)
 then raise check_violation; end if;
 if p_duplicate is not null then
   select * into strict a from actv_payments.mercadopago_attempts where id=p_duplicate and order_id=o.id for update;
   if a.payment_id is null or a.payment_id=o.mercadopago_payment_id or a.state not in ('captured','reversed')
     or not exists(select 1 from public.inscripciones i join actv_payments.items x on x.id=i.actv_order_item_id where x.order_id=o.id)
   then raise check_violation; end if;
   insert into actv_payments.mp_duplicate_refunds(attempt_id,requested_by) values(a.id,p_operator)
     on conflict(attempt_id) do nothing;
   select * into strict d from actv_payments.mp_duplicate_refunds where attempt_id=a.id;
   result:=to_jsonb(d)||jsonb_build_object('amount',o.amount,'duplicate',true);
 else
   select * into strict a from actv_payments.mercadopago_attempts where order_id=o.id and payment_id=o.mercadopago_payment_id;
   select array_agg(distinct x order by x) into ids from unnest(p_items) x;
   if p_request is null or ids is null or cardinality(ids)<>cardinality(p_items) or array_position(ids,null) is not null
     or length(trim(coalesce(p_reason,''))) not between 3 and 500 or p_scoped is null then raise check_violation; end if;
   select * into r from actv_payments.participant_refund_requests where id=p_request;
   if found then
     if (r.order_id,r.item_ids,r.reason,r.participant_scoped,r.requested_by) is distinct from
        (o.id,ids,trim(p_reason),p_scoped,p_operator) then raise check_violation; end if;
   else
     select count(*),sum(i.amount) into n,total from actv_payments.items i join public.inscripciones e
       on e.actv_order_item_id=i.id where i.order_id=o.id and i.id=any(ids);
     if n<>cardinality(ids) or total<=0 or o.mercadopago_disputed
       or (actv_payments.financial_order_state(o.id)->>'hold')::boolean
       or exists(select 1 from actv_payments.refund_requests where order_id=o.id and coalesce(provider_status,'requested') not in ('failed','canceled'))
       or exists(select 1 from actv_payments.participant_refund_requests where order_id=o.id and
         (status in ('requested','pending','requires_action') or (status='succeeded' and item_ids && ids)))
       or total+o.mercadopago_refunded>c.amount then raise check_violation; end if;
     insert into actv_payments.participant_refund_requests(id,order_id,item_ids,amount,requested_by,reason,refund_application_fee,participant_scoped)
     values(p_request,o.id,ids,total,p_operator,trim(p_reason),false,p_scoped) returning * into r;
     perform actv_payments.refresh_eligibility(o.id);
   end if;
   result:=to_jsonb(r)||jsonb_build_object('duplicate',false,'known_refunds',coalesce((
     select jsonb_object_agg(provider_refund_id,amount) from actv_payments.participant_refund_requests
     where order_id=o.id and status='succeeded' and provider_refund_id is not null
   ),'{}'::jsonb));
 end if;
 return result||jsonb_build_object('order_id',o.id,'attempt_id',a.id,'payment_id',a.payment_id,
   'collector',o.mercadopago_collector_id,'captured',c.amount);
end $function$;
revoke all on function public.actv_begin_mp_scoped_refund_mode(boolean, uuid, uuid, uuid, uuid[], text, boolean, uuid) from public,anon,authenticated,service_role;
grant execute on function public.actv_begin_mp_scoped_refund_mode(boolean, uuid, uuid, uuid, uuid[], text, boolean, uuid) to service_role;

CREATE OR REPLACE FUNCTION public.actv_begin_mp_scoped_refund(p_operator uuid, p_order uuid, p_request uuid, p_items uuid[], p_reason text, p_scoped boolean, p_duplicate uuid)
 RETURNS jsonb
 language sql security definer set search_path='' as $$
  select public.actv_begin_mp_scoped_refund_mode(false,p_operator,p_order,p_request,p_items,p_reason,p_scoped,p_duplicate);
$$;

CREATE OR REPLACE FUNCTION public.actv_read_mp_refund_recovery_mode(p_live_mode boolean, p_operator uuid, p_order uuid, p_request uuid, p_duplicate uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o actv_payments.orders; c actv_payments.captures; a actv_payments.mercadopago_attempts;
  r actv_payments.participant_refund_requests; d actv_payments.mp_duplicate_refunds; result jsonb;
begin
  if not actv_payments.is_manager(p_operator) then raise insufficient_privilege; end if;
  if (p_request is null)=(p_duplicate is null) then raise check_violation; end if;
  select * into strict o from actv_payments.orders where id=p_order and live_mode=p_live_mode
    and mercadopago_direct and channel='online' and currency='mxn';
  select * into strict c from actv_payments.captures where order_id=o.id;
  if (c.live_mode,c.provider_payment_id,c.amount,c.currency) is distinct from
      (o.live_mode,o.mercadopago_payment_id,o.amount,o.currency) then raise check_violation; end if;
  if p_duplicate is not null then
    select * into strict a from actv_payments.mercadopago_attempts
      where id=p_duplicate and order_id=o.id and payment_id<>o.mercadopago_payment_id
        and state in ('captured','reversed');
    select * into strict d from actv_payments.mp_duplicate_refunds where attempt_id=a.id;
    result:=to_jsonb(d)||jsonb_build_object('amount',o.amount,'duplicate',true);
  else
    select * into strict a from actv_payments.mercadopago_attempts where order_id=o.id and payment_id=o.mercadopago_payment_id;
    select * into strict r from actv_payments.participant_refund_requests where id=p_request and order_id=o.id
      and status in ('requested','pending','requires_action','succeeded');
    result:=to_jsonb(r)||jsonb_build_object('duplicate',false,'known_refunds',coalesce((
      select jsonb_object_agg(provider_refund_id,amount) from actv_payments.participant_refund_requests
      where order_id=o.id and id<>r.id and provider_refund_id is not null
    ),'{}'::jsonb));
  end if;
  return result||jsonb_build_object('order_id',o.id,'attempt_id',a.id,'payment_id',a.payment_id,
    'collector',o.mercadopago_collector_id,'captured',c.amount);
end $function$;
revoke all on function public.actv_read_mp_refund_recovery_mode(boolean, uuid, uuid, uuid, uuid) from public,anon,authenticated,service_role;
grant execute on function public.actv_read_mp_refund_recovery_mode(boolean, uuid, uuid, uuid, uuid) to service_role;

CREATE OR REPLACE FUNCTION public.actv_read_mp_refund_recovery(p_operator uuid, p_order uuid, p_request uuid, p_duplicate uuid)
 RETURNS jsonb
 language sql stable security definer set search_path='' as $$
  select public.actv_read_mp_refund_recovery_mode(false,p_operator,p_order,p_request,p_duplicate);
$$;

CREATE OR REPLACE FUNCTION public.actv_claim_mp_refund_dispatch_mode(p_live_mode boolean, p_request uuid, p_attempt uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
  update actv_payments.participant_refund_requests r
    set mp_dispatch_claimed_at=coalesce(r.mp_dispatch_claimed_at,clock_timestamp())
  from actv_payments.mercadopago_attempts a,actv_payments.orders o
  where r.id=p_request and a.id=p_attempt and o.id=r.order_id and a.order_id=o.id
    and a.payment_id=o.mercadopago_payment_id and o.mercadopago_direct and o.live_mode=p_live_mode
    and r.status='requested' and r.provider_refund_id is null
    and r.requested_at>clock_timestamp()-interval '15 minutes';
  return found;
end $function$;
revoke all on function public.actv_claim_mp_refund_dispatch_mode(boolean, uuid, uuid) from public,anon,authenticated,service_role;
grant execute on function public.actv_claim_mp_refund_dispatch_mode(boolean, uuid, uuid) to service_role;

CREATE OR REPLACE FUNCTION public.actv_claim_mp_refund_dispatch(p_request uuid, p_attempt uuid)
 RETURNS boolean
 language sql security definer set search_path='' as $$
  select public.actv_claim_mp_refund_dispatch_mode(false,p_request,p_attempt);
$$;

CREATE OR REPLACE FUNCTION public.actv_cancel_unsubmitted_mp_refund_mode(p_live_mode boolean, p_operator uuid, p_order uuid, p_request uuid, p_reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
  if not actv_payments.is_manager(p_operator) then raise insufficient_privilege; end if;
  if length(trim(coalesce(p_reason,''))) not between 3 and 500 then raise check_violation; end if;
  perform 1 from actv_payments.orders o where o.id=p_order and o.mercadopago_direct and o.live_mode=p_live_mode for update;
  if not found then raise check_violation; end if;
  update actv_payments.participant_refund_requests set status='canceled',observed_at=now(),
    mp_cancel_reason=trim(p_reason),mp_cancelled_by=p_operator
  where id=p_request and order_id=p_order and status='requested' and provider_refund_id is null
    and mp_dispatch_claimed_at is null;
  if not found then return false; end if;
  perform actv_payments.refresh_eligibility(p_order);
  return true;
end $function$;
revoke all on function public.actv_cancel_unsubmitted_mp_refund_mode(boolean, uuid, uuid, uuid, text) from public,anon,authenticated,service_role;
grant execute on function public.actv_cancel_unsubmitted_mp_refund_mode(boolean, uuid, uuid, uuid, text) to service_role;

CREATE OR REPLACE FUNCTION public.actv_cancel_unsubmitted_mp_refund(p_operator uuid, p_order uuid, p_request uuid, p_reason text)
 RETURNS boolean
 language sql security definer set search_path='' as $$
  select public.actv_cancel_unsubmitted_mp_refund_mode(false,p_operator,p_order,p_request,p_reason);
$$;

CREATE OR REPLACE FUNCTION public.actv_claim_mp_known_refund_mode(p_live_mode boolean)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with participant as (
    select r.id, r.recovery_after due_at, 'participant' kind
    from actv_payments.participant_refund_requests r
    join actv_payments.orders o on o.id=r.order_id
    join actv_payments.captures c on c.order_id=o.id and c.provider_payment_id=o.mercadopago_payment_id
      and c.live_mode=o.live_mode and c.amount=o.amount and c.currency=o.currency
    join actv_payments.mercadopago_attempts a on a.order_id=o.id and a.payment_id=o.mercadopago_payment_id
    where o.live_mode=p_live_mode and o.mercadopago_direct and o.payment_provider='mercadopago' and o.channel='online'
      and r.status in ('requested','pending','requires_action') and r.provider_refund_id is not null
      and r.recovery_after<=now()
    order by r.recovery_after,r.id limit 1 for update of r skip locked
  ), duplicate as (
    select d.id, d.recovery_after due_at, 'duplicate' kind
    from actv_payments.mp_duplicate_refunds d
    join actv_payments.mercadopago_attempts a on a.id=d.attempt_id
    join actv_payments.orders o on o.id=a.order_id and o.mercadopago_payment_id<>a.payment_id
    where o.live_mode=p_live_mode and o.mercadopago_direct and o.payment_provider='mercadopago' and o.channel='online'
      and d.provider_refund_id is not null and d.status='pending' and d.recovery_after<=now()
    order by d.recovery_after,d.id limit 1 for update of d skip locked
  ), late as (
    select r.id, r.recovery_after due_at, 'late' kind
    from actv_payments.refund_requests r
    join actv_payments.orders o on o.id=r.order_id
    join actv_payments.captures c on c.order_id=o.id and c.provider_payment_id=o.mercadopago_payment_id
      and c.live_mode=o.live_mode and c.amount=o.amount and c.currency=o.currency
    join actv_payments.mercadopago_attempts a on a.order_id=o.id and a.payment_id=o.mercadopago_payment_id
    where o.live_mode=p_live_mode and o.mercadopago_direct and o.payment_provider='mercadopago' and o.channel='online'
      and r.reason='late_payment' and r.provider_refund_id is not null and r.provider_status='pending'
      and r.recovery_after<=now()
    order by r.recovery_after,r.id limit 1 for update of r skip locked
  ), due as (
    select * from participant union all select * from duplicate union all select * from late
    order by due_at,id,kind limit 1
  ), claimed as (
    update actv_payments.participant_refund_requests r
      set recovery_attempts=least(24,r.recovery_attempts+1),
          recovery_after=now()+make_interval(mins=>least(60,2*(r.recovery_attempts+1)))
      from due where due.kind='participant' and r.id=due.id returning r.*
  ), extra as (
    update actv_payments.mp_duplicate_refunds d set recovery_after=now()+interval '5 minutes'
      from due where due.kind='duplicate' and d.id=due.id returning d.*
  ), whole as (
    update actv_payments.refund_requests r
      set recovery_attempts=least(24,r.recovery_attempts+1),
          recovery_after=now()+make_interval(mins=>least(60,2*(r.recovery_attempts+1)))
      from due where due.kind='late' and r.id=due.id returning r.*
  )
  select to_jsonb(r)||jsonb_build_object(
    'duplicate',false,'attempt_id',a.id,'payment_id',a.payment_id,
    'collector',o.mercadopago_collector_id,'captured',o.amount,
    'known_refunds',coalesce((select jsonb_object_agg(prior.provider_refund_id,prior.amount)
      from actv_payments.participant_refund_requests prior where prior.order_id=o.id
        and prior.id<>r.id and prior.provider_refund_id is not null),'{}'::jsonb)
  )
  from claimed r join actv_payments.orders o on o.id=r.order_id
  join actv_payments.mercadopago_attempts a on a.order_id=o.id and a.payment_id=o.mercadopago_payment_id
  union all
  select jsonb_build_object('id',d.id,'order_id',o.id,'amount',o.amount,'captured',o.amount,
    'provider_refund_id',d.provider_refund_id,'requested_at',d.requested_at,'status',d.status,
    'recovery_after',d.recovery_after,'duplicate',true,'attempt_id',a.id,'payment_id',a.payment_id,
    'collector',o.mercadopago_collector_id)
  from extra d join actv_payments.mercadopago_attempts a on a.id=d.attempt_id
  join actv_payments.orders o on o.id=a.order_id
  union all
  select jsonb_build_object('id',r.id,'order_id',o.id,'amount',o.amount,'captured',o.amount,
    'provider_refund_id',r.provider_refund_id,'requested_at',r.requested_at,'status',r.provider_status,
    'recovery_after',r.recovery_after,'duplicate',false,'attempt_id',a.id,'payment_id',a.payment_id,
    'collector',o.mercadopago_collector_id)
  from whole r join actv_payments.orders o on o.id=r.order_id
  join actv_payments.mercadopago_attempts a on a.order_id=o.id and a.payment_id=o.mercadopago_payment_id
$function$;
revoke all on function public.actv_claim_mp_known_refund_mode(boolean) from public,anon,authenticated,service_role;
grant execute on function public.actv_claim_mp_known_refund_mode(boolean) to service_role;

CREATE OR REPLACE FUNCTION public.actv_claim_mp_known_refund()
 RETURNS jsonb
 language sql security definer set search_path='' as $$
  select public.actv_claim_mp_known_refund_mode(false);
$$;

CREATE OR REPLACE FUNCTION public.actv_defer_mp_refund_lookup_mode(p_live_mode boolean, p_request uuid, p_refund text, p_lease timestamp with time zone, p_wait integer)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  update actv_payments.participant_refund_requests r set recovery_after=
    greatest(r.recovery_after,clock_timestamp()+make_interval(secs=>least(3600,greatest(1,p_wait))))
  from actv_payments.orders o
  where r.id=p_request and r.provider_refund_id=p_refund and r.recovery_after=p_lease
    and r.status in ('requested','pending','requires_action') and o.id=r.order_id
    and o.payment_provider='mercadopago' and o.mercadopago_direct and o.live_mode=p_live_mode;
  update actv_payments.mp_duplicate_refunds d set recovery_after=
    greatest(d.recovery_after,clock_timestamp()+make_interval(secs=>least(3600,greatest(1,p_wait))))
  from actv_payments.mercadopago_attempts a join actv_payments.orders o on o.id=a.order_id
  where d.attempt_id=a.id and d.id=p_request and d.provider_refund_id=p_refund and d.recovery_after=p_lease
    and d.status='pending' and o.payment_provider='mercadopago' and o.mercadopago_direct and o.live_mode=p_live_mode;
  update actv_payments.refund_requests r set recovery_after=
    greatest(r.recovery_after,clock_timestamp()+make_interval(secs=>least(3600,greatest(1,p_wait))))
  from actv_payments.orders o
  where r.id=p_request and r.provider_refund_id=p_refund and r.recovery_after=p_lease
    and r.provider_status='pending' and r.reason='late_payment' and o.id=r.order_id
    and o.payment_provider='mercadopago' and o.mercadopago_direct and o.live_mode=p_live_mode
$function$;
revoke all on function public.actv_defer_mp_refund_lookup_mode(boolean, uuid, text, timestamp with time zone, integer) from public,anon,authenticated,service_role;
grant execute on function public.actv_defer_mp_refund_lookup_mode(boolean, uuid, text, timestamp with time zone, integer) to service_role;

CREATE OR REPLACE FUNCTION public.actv_defer_mp_refund_lookup(p_request uuid, p_refund text, p_lease timestamp with time zone, p_wait integer)
 RETURNS void
 language sql security definer set search_path='' as $$
  select public.actv_defer_mp_refund_lookup_mode(false,p_request,p_refund,p_lease,p_wait);
$$;

CREATE OR REPLACE FUNCTION public.actv_record_mp_scoped_refund_mode(p_live_mode boolean, p_request uuid, p_attempt uuid, p_refund text, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare late record;
begin
  perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
  if p_status is null or p_status not in ('pending','succeeded') then raise check_violation; end if;
  select o.id,o.amount,a.payment_id,r.provider_status into late
  from actv_payments.mercadopago_attempts a
  join actv_payments.orders o on o.id=a.order_id and o.mercadopago_payment_id=a.payment_id
  join actv_payments.captures c on c.order_id=o.id and c.provider_payment_id=a.payment_id
    and c.live_mode=o.live_mode and c.amount=o.amount and c.currency=o.currency
  join actv_payments.refund_requests r on r.order_id=o.id
  where a.id=p_attempt and o.live_mode=p_live_mode and o.mercadopago_direct and o.payment_provider='mercadopago'
    and o.channel='online' and r.reason='late_payment' and r.provider_status in ('pending','succeeded')
    and r.id=p_request and r.provider_refund_id=p_refund and p_refund ~ '^[1-9][0-9]{0,18}$'
    for update of o,r;
  if found then
    if late.provider_status='succeeded' then p_status:='succeeded';
    elsif p_status='succeeded' then
      perform public.actv_apply_mp_direct_mode(p_live_mode,p_attempt,late.payment_id,'reversed',late.amount,null,null);
      update actv_payments.refund_requests set provider_status='succeeded',observed_at=now(),recovery_failure=null
        where id=p_request;
    end if;
    return jsonb_build_object('id',p_request,'refund',p_refund,'status',p_status,'amount',late.amount);
  end if;
  if not exists(select from actv_payments.mercadopago_attempts a
      join actv_payments.orders o on o.id=a.order_id where a.id=p_attempt and (
        (a.payment_id=o.mercadopago_payment_id and exists(select from actv_payments.participant_refund_requests
          where id=p_request and order_id=o.id and provider_refund_id=p_refund))
        or (a.payment_id<>o.mercadopago_payment_id and exists(select from actv_payments.mp_duplicate_refunds
          where id=p_request and attempt_id=a.id and provider_refund_id=p_refund))))
    then raise check_violation; end if;
  return actv_payments.actv_record_mp_scoped_refund_mode(p_live_mode,p_request,p_attempt,p_refund,p_status);
end $function$;
revoke all on function public.actv_record_mp_scoped_refund_mode(boolean, uuid, uuid, text, text) from public,anon,authenticated,service_role;
grant execute on function public.actv_record_mp_scoped_refund_mode(boolean, uuid, uuid, text, text) to service_role;

CREATE OR REPLACE FUNCTION public.actv_record_mp_scoped_refund(p_request uuid, p_attempt uuid, p_refund text, p_status text)
 RETURNS jsonb
 language sql security definer set search_path='' as $$
  select public.actv_record_mp_scoped_refund_mode(false,p_request,p_attempt,p_refund,p_status);
$$;

CREATE OR REPLACE FUNCTION public.actv_record_mp_dispatch_result_mode(p_live_mode boolean, p_request uuid, p_attempt uuid, p_refund text, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
  if not exists(select from actv_payments.mercadopago_attempts a
    join actv_payments.orders o on o.id=a.order_id where a.id=p_attempt and (
      (a.payment_id=o.mercadopago_payment_id and exists(select from actv_payments.participant_refund_requests
        where id=p_request and order_id=o.id and mp_dispatch_claimed_at is not null
          and requested_at between clock_timestamp()-interval '16 minutes' and clock_timestamp()))
      or (a.payment_id<>o.mercadopago_payment_id and exists(select from actv_payments.mp_duplicate_refunds
        where id=p_request and attempt_id=a.id and requested_at between clock_timestamp()-interval '16 minutes' and clock_timestamp()))))
    then raise check_violation; end if;
  return actv_payments.actv_record_mp_scoped_refund_mode(p_live_mode,p_request,p_attempt,p_refund,p_status);
end $function$;
revoke all on function public.actv_record_mp_dispatch_result_mode(boolean, uuid, uuid, text, text) from public,anon,authenticated,service_role;
grant execute on function public.actv_record_mp_dispatch_result_mode(boolean, uuid, uuid, text, text) to service_role;

CREATE OR REPLACE FUNCTION public.actv_record_mp_dispatch_result(p_request uuid, p_attempt uuid, p_refund text, p_status text)
 RETURNS jsonb
 language sql security definer set search_path='' as $$
  select public.actv_record_mp_dispatch_result_mode(false,p_request,p_attempt,p_refund,p_status);
$$;

CREATE OR REPLACE FUNCTION public.actv_bind_mp_reviewed_refund_mode(p_live_mode boolean, p_operator uuid, p_order uuid, p_request uuid, p_attempt uuid, p_payment text, p_refund text, p_amount bigint, p_items uuid[], p_created timestamp with time zone, p_case text, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o actv_payments.orders; a actv_payments.mercadopago_attempts; r actv_payments.participant_refund_requests;
  d actv_payments.mp_duplicate_refunds; requested timestamptz; prior text; result jsonb;
begin
  perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
  if not actv_payments.is_manager(p_operator) then raise insufficient_privilege; end if;
  select * into strict o from actv_payments.orders where id=p_order and mercadopago_direct and live_mode=p_live_mode
    and channel='online' and currency='mxn' for update;
  select * into strict a from actv_payments.mercadopago_attempts where id=p_attempt and order_id=o.id
    and payment_id=p_payment for update;
  if p_payment is null or p_refund is null or p_refund !~ '^[1-9][0-9]{0,18}$'
    or p_case is null or p_case !~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{5,79}$'
    or p_status is null or p_status not in ('pending','succeeded')
    or not exists(select from actv_payments.captures where order_id=o.id and live_mode=p_live_mode
      and provider_payment_id=o.mercadopago_payment_id and currency=o.currency and amount=o.amount)
    then raise check_violation; end if;

  if a.payment_id=o.mercadopago_payment_id then
    select * into strict r from actv_payments.participant_refund_requests
      where id=p_request and order_id=o.id for update;
    if r.mp_dispatch_claimed_at is null or r.status not in ('requested','pending','requires_action','succeeded')
      or r.amount is distinct from p_amount or r.item_ids is distinct from p_items
      or exists(select from actv_payments.participant_refund_requests
        where order_id=o.id and id<>p_request and provider_refund_id=p_refund)
      then raise check_violation; end if;
    requested:=r.requested_at;
    prior:=r.provider_refund_id;
  else
    select * into strict d from actv_payments.mp_duplicate_refunds
      where id=p_request and attempt_id=a.id for update;
    if a.state not in ('captured','reversed') or p_items is distinct from '{}'::uuid[]
      or o.amount is distinct from p_amount then raise check_violation; end if;
    requested:=d.requested_at;
    prior:=d.provider_refund_id;
  end if;

  if p_created is null or p_created<greatest(requested,r.mp_dispatch_claimed_at)-interval '1 minute'
    or p_created>requested+interval '16 minutes' or p_created>clock_timestamp()+interval '1 minute'
    then raise check_violation; end if;
  if prior is null then
    insert into actv_payments.mp_refund_review(request_id,order_id,attempt_id,payment_id,provider_refund_id,
      amount,item_ids,operator_id,support_case,provider_created_at)
      values(p_request,o.id,a.id,p_payment,p_refund,p_amount,p_items,p_operator,p_case,p_created);
  elsif prior<>p_refund or not exists(select from actv_payments.mp_refund_review where request_id=p_request
      and order_id=o.id and attempt_id=a.id and payment_id=p_payment and provider_refund_id=p_refund
      and amount=p_amount and item_ids=p_items and support_case=p_case and provider_created_at=p_created) then
    raise check_violation;
  end if;
  result:=actv_payments.actv_record_mp_scoped_refund_mode(p_live_mode,p_request,a.id,p_refund,p_status);
  return result;
end $function$;
revoke all on function public.actv_bind_mp_reviewed_refund_mode(boolean, uuid, uuid, uuid, uuid, text, text, bigint, uuid[], timestamp with time zone, text, text) from public,anon,authenticated,service_role;
grant execute on function public.actv_bind_mp_reviewed_refund_mode(boolean, uuid, uuid, uuid, uuid, text, text, bigint, uuid[], timestamp with time zone, text, text) to service_role;

CREATE OR REPLACE FUNCTION public.actv_bind_mp_reviewed_refund(p_operator uuid, p_order uuid, p_request uuid, p_attempt uuid, p_payment text, p_refund text, p_amount bigint, p_items uuid[], p_created timestamp with time zone, p_case text, p_status text)
 RETURNS jsonb
 language sql security definer set search_path='' as $$
  select public.actv_bind_mp_reviewed_refund_mode(false,p_operator,p_order,p_request,p_attempt,p_payment,p_refund,p_amount,p_items,p_created,p_case,p_status);
$$;

commit;
