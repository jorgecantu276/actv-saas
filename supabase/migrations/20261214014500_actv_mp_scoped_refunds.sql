begin;

create table actv_payments.mp_duplicate_refunds (
 attempt_id uuid primary key references actv_payments.mercadopago_attempts,
 id uuid not null unique default gen_random_uuid(),
 requested_by uuid not null,
 requested_at timestamptz not null default now(),
 provider_refund_id text unique check(provider_refund_id ~ '^[1-9][0-9]{0,18}$'),
 status text not null default 'requested' check(status in ('requested','pending','succeeded'))
);
alter table actv_payments.mp_duplicate_refunds enable row level security;
revoke all on actv_payments.mp_duplicate_refunds from public,anon,authenticated,service_role;

alter function actv_payments.financial_order_state(uuid) rename to financial_order_state_previous;
alter function actv_payments.financial_item_state(uuid) rename to financial_item_state_previous;

create function actv_payments.financial_order_state(p_order uuid) returns jsonb
language sql stable set search_path='' as $$
 select case when o.mercadopago_direct then jsonb_build_object(
   'captured',coalesce(c.amount,0),'refunded',o.mercadopago_refunded,'pending',r.pending,
   'hold',c.order_id is null or o.mercadopago_disputed or r.whole or o.mercadopago_refunded<>r.mapped)
 else actv_payments.financial_order_state_previous(p_order) end
 from actv_payments.orders o left join actv_payments.captures c on c.order_id=o.id
 cross join lateral (
   select coalesce(sum(amount) filter(where status='succeeded' and provider_refund_id is not null),0) mapped,
     coalesce(sum(amount) filter(where status in ('requested','pending','requires_action')),0) pending,
     coalesce(bool_or(not participant_scoped and status not in ('failed','canceled')),false) whole
   from actv_payments.participant_refund_requests where order_id=o.id
 ) r where o.id=p_order
$$;

create function actv_payments.financial_item_state(p_order uuid)
returns table(item_id uuid,eligible boolean,refunded_minor bigint,mapped boolean)
language sql stable set search_path='' as $$
 select f.* from actv_payments.financial_item_state_previous(p_order) f
 where not exists(select 1 from actv_payments.orders where id=p_order and mercadopago_direct)
 union all
 select i.id, not (s.j->>'hold')::boolean and not r.blocked,
   case when r.refunded then i.amount else 0 end,r.mapped
 from actv_payments.items i join actv_payments.orders o on o.id=i.order_id and o.mercadopago_direct
 cross join lateral(select actv_payments.financial_order_state(o.id) j) s
 cross join lateral (
   select count(*)>0 mapped,coalesce(bool_or(status not in ('failed','canceled')),false) blocked,
     coalesce(bool_or(status='succeeded' and provider_refund_id is not null),false) refunded
   from actv_payments.participant_refund_requests where order_id=o.id and i.id=any(item_ids)
 ) r where i.order_id=p_order
$$;

revoke all on function actv_payments.financial_order_state(uuid),actv_payments.financial_item_state(uuid)
 from public,anon,authenticated,service_role;

create or replace function public.actv_pending_participant_refunds(p_live_mode boolean,p_limit integer)
returns jsonb language sql security definer set search_path='' as $$
 with due as (select r.id from actv_payments.participant_refund_requests r
 join actv_payments.orders o on o.id=r.order_id where o.live_mode=p_live_mode and o.payment_provider='stripe' and o.channel<>'cash'
 and r.status in ('requested','pending','requires_action') and r.recovery_after<=now()
 order by r.recovery_after,r.id limit least(greatest(p_limit,1),5) for update of r skip locked),
 claimed as(update actv_payments.participant_refund_requests r set recovery_attempts=least(r.recovery_attempts+1,24),
 recovery_after=now()+make_interval(mins=>least(240,2*(r.recovery_attempts+1))) from due where r.id=due.id returning r.*)
 select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) from (
 select r.*,c.account_id,c.charge_id,c.provider_payment_id payment_id,c.currency,c.amount captured,o.live_mode,o.channel
 from claimed r join actv_payments.orders o on o.id=r.order_id join actv_payments.captures c on c.order_id=o.id) x
$$;

create function public.actv_begin_mp_scoped_refund(p_operator uuid,p_order uuid,p_request uuid,
 p_items uuid[],p_reason text,p_scoped boolean,p_duplicate uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o actv_payments.orders; a actv_payments.mercadopago_attempts; d actv_payments.mp_duplicate_refunds;
 r actv_payments.participant_refund_requests; c actv_payments.captures; ids uuid[]; total bigint; n integer; result jsonb;
begin
 if not actv_payments.is_manager(p_operator) then raise insufficient_privilege; end if;
 perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
 select * into strict o from actv_payments.orders where id=p_order for update;
 select * into strict c from actv_payments.captures where order_id=o.id;
 if o.live_mode or not o.mercadopago_direct or o.currency<>'mxn' or o.channel<>'online'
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
end $$;

create function public.actv_record_mp_scoped_refund(p_request uuid,p_attempt uuid,p_refund text,p_status text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a actv_payments.mercadopago_attempts; o actv_payments.orders; v_amount bigint; v_status text; cumulative bigint;
begin
 perform pg_catalog.pg_advisory_xact_lock(20261126,12100);
 select * into strict a from actv_payments.mercadopago_attempts where id=p_attempt;
 select * into strict o from actv_payments.orders where id=a.order_id for update;
 if o.live_mode or not o.mercadopago_direct or a.payment_id is null or o.mercadopago_payment_id is null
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
     where id=p_request and order_id=o.id and (provider_refund_id is null or provider_refund_id=p_refund)
     returning amount,status into strict v_amount,v_status;
   select coalesce(sum(amount),0) into cumulative from actv_payments.participant_refund_requests
     where order_id=o.id and status='succeeded' and provider_refund_id is not null;
   if v_status='succeeded' then
     perform public.actv_apply_mp_direct(a.id,a.payment_id,'reversed',cumulative,null,null);
   end if;
 end if;
 return jsonb_build_object('id',p_request,'refund',p_refund,'status',v_status,'amount',v_amount);
end $$;

revoke all on function public.actv_begin_mp_scoped_refund(uuid,uuid,uuid,uuid[],text,boolean,uuid),
 public.actv_record_mp_scoped_refund(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.actv_begin_mp_scoped_refund(uuid,uuid,uuid,uuid[],text,boolean,uuid),
 public.actv_record_mp_scoped_refund(uuid,uuid,text,text) to service_role;

create or replace function public.actv_admin_mp_reconciliation(p_operator uuid,p_live_mode boolean,p_order uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not actv_payments.is_manager(p_operator) then raise exception 'No autorizado' using errcode='42501'; end if;
  select jsonb_agg(to_jsonb(detail) order by detail.created_at desc) into result
  from (
    select a.id,a.payment_id,a.created_at,a.last_lookup_error,a.retry_after,
      (a.payment_id is distinct from o.mercadopago_payment_id and o.mercadopago_payment_id is not null
        and a.payment_id is not null and a.state in ('captured','reversed')) as additional_charge,
      (not o.live_mode and a.payment_id<>o.mercadopago_payment_id and coalesce(d.status,'requested')<>'succeeded'
        and (a.state='captured' or d.provider_refund_id is not null)
        and exists(select 1 from public.inscripciones i join actv_payments.items x on x.id=i.actv_order_item_id
          where x.order_id=o.id)) as duplicate_refundable,
      o.amount as duplicate_amount,d.status as duplicate_refund_status,d.provider_refund_id as duplicate_refund_id
    from actv_payments.mercadopago_attempts a join actv_payments.orders o on o.id=a.order_id
    left join actv_payments.mp_duplicate_refunds d on d.attempt_id=a.id
    where o.id=p_order and o.live_mode=p_live_mode and o.mercadopago_direct
      and (a.last_lookup_error is not null or (
        o.mercadopago_payment_id is not null and a.payment_id<>o.mercadopago_payment_id
        and a.state in ('captured','reversed')))
    order by a.created_at desc
    limit 20
  ) detail;
  return coalesce(result,'[]'::jsonb);
end $$;

notify pgrst,'reload schema';
commit;
