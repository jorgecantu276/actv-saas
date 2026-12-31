begin;

CREATE OR REPLACE FUNCTION actv_payments.refresh_financial_eligibility(p_order uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare j jsonb; ok boolean; registered boolean;
begin
 if not exists(select 1 from actv_payments.captures where order_id=p_order) then return false; end if;
 j:=actv_payments.financial_order_state(p_order);
 -- The caller holds the order lock. Initial issuance cannot update any existing
 -- folios. Avoid constructing every item balance under the event lock in that case.
 select exists(select from actv_payments.items i join public.inscripciones r
    on r.actv_order_item_id=i.id where i.order_id=p_order) into registered;
 if registered then
   update public.inscripciones r set actv_eligible=f.eligible from actv_payments.financial_item_state(p_order) f
   where r.actv_order_item_id=f.item_id and r.actv_eligible is distinct from f.eligible;
 end if;
 ok:=not (j->>'hold')::boolean and (j->>'refunded')::bigint=0 and (j->>'captured')::bigint>0;
 if not ok then update actv_payments.orders set state=case when (j->>'refunded')::bigint>=(j->>'captured')::bigint
 and (j->>'captured')::bigint>0 then 'voided' else 'review' end where id=p_order;
 elsif registered
 then update actv_payments.orders set state='issued' where id=p_order; end if;
 return ok;
end $function$;

CREATE OR REPLACE FUNCTION actv_payments.order_json(p_order uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'order_id',o.id,'created_at',o.created_at,'status_token',o.status_token,'channel',o.channel,'state',o.state,
    'amount',o.amount,'currency',o.currency,'account_id',o.account_id,'live_mode',o.live_mode,
    'reader_id',o.reader_id,'expires_at',o.expires_at,'provider_session_id',o.provider_session_id,
    'provider_payment_id',o.provider_payment_id,'event_id',o.event_id,'buyer_email',o.buyer_email,
    'provider',o.payment_provider,'mercadopago_collector_id',o.mercadopago_collector_id,
    'provider_preference_id',o.mercadopago_preference_id,'mercadopago_payment_id',o.mercadopago_payment_id,
    'mercadopago_claim_id',o.mercadopago_claim_id,'stripe_elements',o.stripe_elements,
    'mercadopago_direct',o.mercadopago_direct,
    'application_fee_amount',o.application_fee_amount,
    'items',(select jsonb_agg(jsonb_build_object('name',i.name,'amount',i.amount) order by i.number)
             from actv_payments.items i where i.order_id=o.id),
    'registrations',case when o.state='issued' then coalesce((select jsonb_agg(jsonb_build_object(
        'id',r.id,'created_at',r.created_at,'folio_asignado',r.folio_asignado,
        'monto_pagado',r.monto_pagado,'paquete_comprado',r.paquete_comprado) order by i.number)
      from actv_payments.items i join public.inscripciones r on r.actv_order_item_id=i.id
      where i.order_id=o.id and r.actv_eligible),'[]'::jsonb) else '[]'::jsonb end
  )
  from actv_payments.orders o where o.id=p_order
$function$;

CREATE OR REPLACE FUNCTION public.actv_apply_mp_direct(p_attempt_id uuid, p_payment_id text, p_state text, p_refunded bigint, p_fee bigint, p_notice_version bigint)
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
  if not v_order.mercadopago_direct or p_payment_id is null or p_state is null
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

-- Keep both guards and old entry points for rolling upgrades. The Edge worker
-- constructs all fallible input before requesting this single-use dispatch.
create function public.actv_acquire_mp_dispatch(p_order_id uuid, p_live_mode boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare prepared jsonb; attempt uuid;
begin
  if p_live_mode is distinct from false then raise check_violation; end if;
  prepared:=public.actv_prepare_mp_direct(p_order_id);
  attempt:=(prepared->>'id')::uuid;
  if (prepared->>'send')::boolean is true and public.actv_claim_mp_dispatch(p_order_id,attempt,p_live_mode) then
    return jsonb_build_object('id',attempt,'send',true);
  end if;
  return jsonb_build_object('id',attempt,'send',false);
end $$;
revoke all on function public.actv_acquire_mp_dispatch(uuid,boolean) from public,anon,authenticated;
grant execute on function public.actv_acquire_mp_dispatch(uuid,boolean) to service_role;

commit;
