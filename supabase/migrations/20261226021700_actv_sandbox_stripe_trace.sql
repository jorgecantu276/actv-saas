begin;

-- Staging only. Keep the test evidence private and separate from captures,
-- invoice amounts, registration rights, refund commands and bank matching.
create table actv_payments.sandbox_stripe_fees (
  order_id uuid primary key references actv_payments.captures(order_id),
  account_id text not null,
  charge_id text not null,
  fee_id text not null unique check (fee_id ~ '^fee_[A-Za-z0-9_]+$'),
  amount bigint not null check (amount > 0),
  balance_id text unique,
  checked_at timestamptz not null default now(),
  checked_by uuid not null,
  check (balance_id ~ '^txn_[A-Za-z0-9_]+$')
);
create table actv_payments.sandbox_stripe_fee_returns (
  refund_id text primary key check (refund_id ~ '^fr_[A-Za-z0-9_]+$'),
  fee_id text not null references actv_payments.sandbox_stripe_fees(fee_id),
  amount bigint not null check (amount > 0),
  balance_id text unique check (balance_id ~ '^txn_[A-Za-z0-9_]+$'),
  observed_at timestamptz not null default now()
);
create index on actv_payments.sandbox_stripe_fee_returns(fee_id);
alter table actv_payments.sandbox_stripe_fees enable row level security;
alter table actv_payments.sandbox_stripe_fee_returns enable row level security;
revoke all on actv_payments.sandbox_stripe_fees,actv_payments.sandbox_stripe_fee_returns
  from public,anon,authenticated,service_role;

-- Keep the connected seller's original line, including Stripe's own payout
-- debit. Historical lines have no type or completion evidence until re-read.
alter table actv_payments.settlement_lines add column stripe_type text;
alter table actv_payments.settlements add column sandbox_line_count integer check(sandbox_line_count>0);
-- Account + environment + original source are deliberately distinct
-- from the original transaction primary key used for import deduplication.
create index on actv_payments.settlement_lines(account_id,live_mode,payout_id);
create index on actv_payments.settlement_lines(account_id,live_mode,source) where source is not null;

-- Protect the original linkage even if a retry from the previous staging
-- webhook still calls the legacy upsert after an import has been verified.
create function actv_payments.guard_sandbox_statement() returns trigger
language plpgsql set search_path='' as $$
begin
  if (new.account_id,new.live_mode,new.id,new.payout_id,new.source,new.amount,new.fee,new.net,new.currency,new.stripe_type)
    is distinct from
    (old.account_id,old.live_mode,old.id,old.payout_id,old.source,old.amount,old.fee,old.net,old.currency,old.stripe_type)
  then raise exception 'No se puede reasignar un movimiento verificado' using errcode='23514'; end if;
  return new;
end $$;
revoke all on function actv_payments.guard_sandbox_statement() from public,anon,authenticated,service_role;
create trigger actv_guard_sandbox_statement before update on actv_payments.settlement_lines
  for each row when (not old.live_mode and old.stripe_type is not null)
  execute function actv_payments.guard_sandbox_statement();

-- Store typed pages only in test mode. An interrupted import never publishes
-- a completion mark. On replay, the identity and economics of a line must
-- agree with the existing record. An old webhook cannot move a statement line.
create function public.actv_sandbox_payout_page(
  p_account_id text,p_payout_id text,p_lines jsonb,p_final_count integer
) returns void language plpgsql security definer set search_path='' as $$
declare
  s actv_payments.settlements;
  actual integer;
begin
  select * into strict s from actv_payments.settlements
    where account_id=p_account_id and not live_mode and payout_id=p_payout_id for update;
  if s.currency<>'mxn' or s.amount<=0 or jsonb_typeof(p_lines) is distinct from 'array'
    or jsonb_array_length(p_lines)>100 or (p_final_count is not null and p_final_count<=0)
    or exists(select 1 from jsonb_to_recordset(p_lines) x(id text,source text,amount bigint,fee bigint,net bigint,currency text,type text)
      where coalesce(x.id,'') !~ '^txn_[A-Za-z0-9_]+$' or x.currency is distinct from s.currency
        or coalesce(x.type,'') !~ '^[a-z_]{1,80}$' or x.amount-x.fee is distinct from x.net
        or (x.type='payout' and x.source is distinct from s.payout_id)
        or (x.source=s.payout_id and (x.net<>-s.amount or x.type<>'payout')))
    then raise exception 'Página de liquidación inválida' using errcode='22023'; end if;

  insert into actv_payments.settlement_lines as l(account_id,live_mode,payout_id,id,source,amount,fee,net,currency,stripe_type)
  select s.account_id,false,s.payout_id,x.id,x.source,x.amount,x.fee,x.net,x.currency,x.type
    from jsonb_to_recordset(p_lines) x(id text,source text,amount bigint,fee bigint,net bigint,currency text,type text)
  on conflict(account_id,live_mode,id) do update set stripe_type=excluded.stripe_type
    where (l.payout_id,l.source,l.amount,l.fee,l.net,l.currency)
      is not distinct from (excluded.payout_id,excluded.source,excluded.amount,excluded.fee,excluded.net,excluded.currency)
      and (l.stripe_type is null or l.stripe_type=excluded.stripe_type);
  get diagnostics actual=row_count;
  if actual<>jsonb_array_length(p_lines) then
    raise exception 'Movimiento de liquidación incompatible' using errcode='23514';
  end if;
  if p_final_count is not null then
    if (select count(*) from actv_payments.settlement_lines l
        where (l.account_id,l.live_mode,l.payout_id)=(s.account_id,false,s.payout_id)
        and l.stripe_type is not null)<>p_final_count or exists (
      select 1 from actv_payments.settlement_lines l
        where (l.account_id,l.live_mode,l.payout_id)=(s.account_id,false,s.payout_id) and l.stripe_type is null)
      then raise exception 'Estado de cuenta incompleto' using errcode='23514'; end if;
    update actv_payments.settlements set sandbox_line_count=p_final_count
      where (account_id,live_mode,payout_id)=(p_account_id,false,p_payout_id);
  end if;
end $$;

-- The service verifies the connected charge first and then reads application
-- fees with the ACTV platform client. Only normalized observations enter SQL.
-- A fee request or a seller-side statement credit is never payment evidence.
create function public.actv_sandbox_save_commission(p_operator uuid,p_order uuid,p_proof jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  c actv_payments.captures;
  f actv_payments.sandbox_stripe_fees;
  n integer;
begin
  if actv_payments.is_manager(p_operator) is not true then raise insufficient_privilege; end if;
  select x.* into strict c from actv_payments.captures x
    join actv_payments.orders o on o.id=x.order_id
    where o.id=p_order and o.payment_provider='stripe' and not o.live_mode and not x.live_mode
      and (x.account_id,x.provider_payment_id)=(o.account_id,o.provider_payment_id)
      and x.amount=o.amount and x.currency=o.currency and o.currency='mxn' and x.charge_id is not null for update of x;
  if (p_proof->'live_mode') is distinct from 'false'::jsonb or
    (p_proof->>'account',p_proof->>'charge',p_proof->>'currency')
      is distinct from (c.account_id,c.charge_id,c.currency)
    or jsonb_typeof(p_proof->'returns') is distinct from 'array'
    or c.currency<>'mxn'
    or coalesce((p_proof->>'amount')::bigint,0) not between 1 and c.amount
    or (p_proof->>'refunded')::bigint is distinct from
      (select coalesce(sum(x.amount),0) from jsonb_to_recordset(p_proof->'returns') x(amount bigint))
    or (p_proof->>'refunded')::bigint>(p_proof->>'amount')::bigint then
    raise exception 'Evidencia de comisión inválida' using errcode='23514';
  end if;
  insert into actv_payments.sandbox_stripe_fees as a(order_id,account_id,charge_id,fee_id,amount,balance_id,checked_by)
    values(p_order,c.account_id,c.charge_id,p_proof->>'id',(p_proof->>'amount')::bigint,p_proof->>'balance',p_operator)
    on conflict(order_id) do update set balance_id=coalesce(a.balance_id,excluded.balance_id),
      checked_by=excluded.checked_by,checked_at=now()
    where (a.account_id,a.charge_id,a.fee_id,a.amount)=(excluded.account_id,excluded.charge_id,excluded.fee_id,excluded.amount)
      and (a.balance_id is null or a.balance_id=excluded.balance_id)
    returning * into f;
  if not found then raise exception 'Comisión incompatible' using errcode='23514'; end if;
  insert into actv_payments.sandbox_stripe_fee_returns as a(refund_id,fee_id,amount,balance_id)
    select x.id,f.fee_id,x.amount,x.balance from jsonb_to_recordset(p_proof->'returns') x(id text,amount bigint,balance text)
    on conflict(refund_id) do update set balance_id=coalesce(a.balance_id,excluded.balance_id)
    where (a.fee_id,a.amount)=(excluded.fee_id,excluded.amount)
      and (a.balance_id is null or a.balance_id=excluded.balance_id);
  get diagnostics n=row_count;
  if exists (select 1 from actv_payments.sandbox_stripe_fee_returns r
             where r.fee_id=f.fee_id and r.balance_id=f.balance_id)
    or n<>jsonb_array_length(p_proof->'returns')
    or n<>(select count(*) from actv_payments.sandbox_stripe_fee_returns where fee_id=f.fee_id)
    then raise exception 'Historial de comisión incompatible' using errcode='23514'; end if;
end $$;

-- Race allocations are based on original provider identities, not current seller
-- preference, equal amounts, time proximity or the first order in a payout.
-- Refund identity is resolved through the original Stripe payment adjustment.
create view actv_payments.sandbox_seller_lines with (security_invoker=true) as
select x.account_id,x.payout_id,x.id,x.source,x.amount,x.fee,x.net,x.currency,x.stripe_type,
  case when x.source=s.payout_id then 'payout'
       when x.source=c.charge_id and x.amount=c.amount
         and (x.stripe_type is null or x.stripe_type in ('charge','payment')) then 'charge'
       when a.kind='refund' and a.state='succeeded' then 'refund'
       when a.kind='refund' then 'refund_in_review'
       when a.kind='dispute' then 'dispute'
       when c.order_id is not null then 'related'
       else 'unallocated' end as movement,
  case when x.source<>s.payout_id and not (c.order_id is not null and r.order_id is not null)
       then coalesce(c.order_id,r.order_id) end as order_id
from actv_payments.settlement_lines x
join actv_payments.settlements s using(account_id,live_mode,payout_id)
left join actv_payments.captures c
  on (c.account_id,c.live_mode,c.charge_id,c.currency)=(x.account_id,x.live_mode,x.source,x.currency)
left join actv_payments.adjustments a
  on (a.account_id,a.live_mode,a.reference,a.currency)=(x.account_id,x.live_mode,x.source,x.currency)
left join actv_payments.captures r
  on (r.account_id,r.live_mode,r.provider_payment_id,r.currency)=(a.account_id,a.live_mode,a.payment_id,a.currency)
where not x.live_mode;

-- A batch can include several races. Sum signed net, including unknown lines
-- for seller arithmetic, but exclude the transfer that the batch itself funds.
create view actv_payments.sandbox_seller_payouts with (security_invoker=true) as
select s.account_id,s.payout_id,s.amount,s.state,s.currency,s.recorded_at,s.bank_amount,
  s.bank_matched_at, t.funding,t.debit,t.ledger,t.line_count,t.unassigned,
  s.sandbox_line_count is not null and s.sandbox_line_count=t.line_count as fully_imported,
  case when s.bank_matched_at is null or s.bank_amount is null then 'missing'
       when s.bank_amount=s.amount then 'recorded_equal' else 'variance' end as bank_status,
  case when t.line_count=0 then 'no_lines'
       when t.invalid>0 or t.transfers>1 then 'invalid_lines'
       when s.sandbox_line_count is distinct from t.line_count then 'unverified_import'
       when t.funding is distinct from s.amount then 'variance'
       when t.unassigned>0 then 'unallocated'
       else 'balanced' end as component_status
from actv_payments.settlements s
cross join lateral (
  select count(*) line_count,
    sum(l.net) filter(where l.movement<>'payout') funding,
    sum(l.net) filter(where l.movement='payout') debit,
    sum(l.net) ledger, count(*) filter(where l.movement='payout') transfers,
    count(*) filter(where l.movement<>'payout'
      and (l.order_id is null or l.movement in ('refund_in_review','dispute'))) unassigned,
    count(*) filter(where l.currency<>s.currency or (l.movement='payout' and l.net<>-s.amount)) invalid
  from actv_payments.sandbox_seller_lines l
  where (l.account_id,l.payout_id)=(s.account_id,s.payout_id)
) t
where not s.live_mode;

revoke all on actv_payments.sandbox_seller_lines,actv_payments.sandbox_seller_payouts
  from public,anon,authenticated,service_role;

-- Preserve the existing manager summary and live behavior. In sandbox,
-- exclude the payout's own debit from funding just as the race trace does.
-- A zero arithmetic variance still does not establish a bank receipt.
create or replace function public.actv_reconciliation(p_from date,p_to date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_from timestamptz:=p_from::timestamp at time zone 'America/Matamoros';
  v_until timestamptz:=(p_to+1)::timestamp at time zone 'America/Matamoros';
begin
  if not actv_payments.is_manager(auth.uid()) then raise exception 'No autorizado' using errcode='42501'; end if;
  if p_from is null or p_to is null or p_to<p_from or p_to-p_from>92 then raise exception 'Rango inválido'; end if;
  return jsonb_build_object(
    'channels',coalesce((
      with captures as (
        select o.channel,o.live_mode,count(*) as orders,sum(c.amount) as captured
        from actv_payments.captures c join actv_payments.orders o on o.id=c.order_id
        where c.captured_at>=v_from and c.captured_at<v_until group by 1,2
      ), adjustments as (
        select o.channel,o.live_mode,sum(a.amount) as total
        from actv_payments.adjustments a join actv_payments.orders o on
          (o.account_id,o.live_mode,o.provider_payment_id)=(a.account_id,a.live_mode,a.payment_id)
        where a.recorded_at>=v_from and a.recorded_at<v_until
          and ((a.kind='refund' and a.state='succeeded') or (a.kind='dispute' and a.state='lost'))
        group by 1,2
      )
      select jsonb_agg(jsonb_build_object('channel',coalesce(c.channel,a.channel),'live_mode',coalesce(c.live_mode,a.live_mode),
        'orders',coalesce(c.orders,0),'captured',coalesce(c.captured,0),'adjustments',coalesce(a.total,0),
        'net',coalesce(c.captured,0)-coalesce(a.total,0)))
      from captures c full join adjustments a using(channel,live_mode)
    ),'[]'::jsonb),
    'shifts',coalesce((select jsonb_agg(actv_payments.shift_json(id) order by opened_at desc)
      from actv_payments.shifts where opened_at<v_until and (closed_at is null or closed_at>=v_from)),'[]'::jsonb),
    'settlements',coalesce((select jsonb_agg(jsonb_build_object(
      'account_id',s.account_id,'live_mode',s.live_mode,'payout_id',s.payout_id,'state',s.state,
      'amount',s.amount,'currency',s.currency,'lines_total',l.total,'variance',l.total-s.amount,
      'unmatched_charge_lines',l.unmatched,'bank_reference',s.bank_reference,'bank_amount',s.bank_amount,
      'bank_variance',s.bank_amount-s.amount) order by s.recorded_at desc)
      from actv_payments.settlements s
      cross join lateral (select sum(x.net) filter (where s.live_mode or x.source is distinct from s.payout_id) as total,count(*) filter (where x.source like 'ch_%' and c.order_id is null) as unmatched
        from actv_payments.settlement_lines x
        left join actv_payments.captures c on (c.account_id,c.live_mode,c.charge_id)=(x.account_id,x.live_mode,x.source)
        where (x.account_id,x.live_mode,x.payout_id)=(s.account_id,s.live_mode,s.payout_id)) l
      where s.recorded_at>=v_from and s.recorded_at<v_until),'[]'::jsonb),
    'exceptions',coalesce((select jsonb_agg(jsonb_build_object('order_id',o.id,'state',o.state,
      'channel',o.channel,'amount',o.amount,'live_mode',o.live_mode) order by o.created_at desc)
      from actv_payments.orders o where o.created_at>=v_from and o.created_at<v_until
        and (o.state='review' or (o.state='pending' and o.expires_at<=now()))),'[]'::jsonb),
    'webhooks',coalesce((select jsonb_agg(to_jsonb(b)) from (
      select live_mode,count(*) as pending,count(*) filter (where failure_code is not null) as failed,
        min(received_at) as oldest
      from actv_payments.provider_events where processed_at is null group by live_mode
    ) b),'[]'::jsonb)
  );
end $$;

-- Platform balance transactions never enter connected-account settlements.
create table actv_payments.sandbox_platform_batches (
  payout_id text primary key check (payout_id ~ '^po_[A-Za-z0-9_]+$'),
  debit_id text not null unique check (debit_id ~ '^txn_[A-Za-z0-9_]+$'),
  amount bigint not null check (amount>0),
  state text not null check (state in ('paid','failed','canceled','pending','in_transit')),
  checked_by uuid not null,
  checked_at timestamptz not null default now(),
  bank_reference text unique,
  bank_amount bigint,
  bank_actor uuid,
  bank_at timestamptz
);
create table actv_payments.sandbox_platform_lines (
  balance_id text primary key check (balance_id ~ '^txn_[A-Za-z0-9_]+$'),
  payout_id text not null references actv_payments.sandbox_platform_batches,
  source text,
  stripe_type text not null,
  amount bigint not null,
  fee bigint not null,
  net bigint not null check(net=amount-fee)
);
create index on actv_payments.sandbox_platform_lines(payout_id);
alter table actv_payments.sandbox_platform_batches enable row level security;
alter table actv_payments.sandbox_platform_lines enable row level security;
revoke all on actv_payments.sandbox_platform_batches,actv_payments.sandbox_platform_lines
  from public,anon,authenticated,service_role;

-- A complete automatic statement is saved atomically. Incomplete or changed
-- replays cannot replace evidence. A later failure invalidates a paid status.
create function public.actv_sandbox_platform_statement(p_operator uuid,p_statement jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  b actv_payments.sandbox_platform_batches;
  n integer;
begin
  if actv_payments.is_manager(p_operator) is not true then raise insufficient_privilege; end if;
  if p_statement->'live_mode' is distinct from 'false'::jsonb or p_statement->>'currency' is distinct from 'mxn'
    or p_statement->'automatic' is distinct from 'true'::jsonb then raise invalid_parameter_value; end if;
  if p_statement->>'state' in ('failed','canceled') then
    update actv_payments.sandbox_platform_batches set state=p_statement->>'state',checked_at=now(),checked_by=p_operator
    where payout_id=p_statement->>'id' and amount=(p_statement->>'amount')::bigint;
    if not found then raise no_data_found; end if;
    return;
  end if;
  if p_statement->>'state' is distinct from 'paid' or p_statement->>'reconciliation' is distinct from 'completed'
    or jsonb_typeof(p_statement->'lines') is distinct from 'array'
    or jsonb_array_length(p_statement->'lines')=0 then raise invalid_parameter_value; end if;
  insert into actv_payments.sandbox_platform_batches as h(payout_id,debit_id,amount,state,checked_by)
    values(p_statement->>'id',p_statement->>'debit',(p_statement->>'amount')::bigint,'paid',p_operator)
    on conflict(payout_id) do update set checked_at=now(),checked_by=p_operator
    where (h.amount,h.debit_id,h.state)=(excluded.amount,excluded.debit_id,'paid')
    returning * into b;
  if not found then raise check_violation; end if;
  -- The upsert locks the batch before checking that its membership is fixed.
  if exists(select from actv_payments.sandbox_platform_lines where payout_id=b.payout_id)
    and (select count(*) from actv_payments.sandbox_platform_lines where payout_id=b.payout_id)
      <>jsonb_array_length(p_statement->'lines') then raise check_violation; end if;
  insert into actv_payments.sandbox_platform_lines as l(balance_id,payout_id,source,stripe_type,amount,fee,net)
    select x.id,b.payout_id,x.source,x.type,x.amount,x.fee,x.net
    from jsonb_to_recordset(p_statement->'lines') x(id text,source text,type text,amount bigint,fee bigint,net bigint,currency text)
    where x.currency='mxn' and x.type ~ '^[a-z_]+$' and x.id<>b.debit_id and x.source is distinct from b.payout_id
    on conflict(balance_id) do update set net=excluded.net
      where (l.payout_id,l.source,l.stripe_type,l.amount,l.fee,l.net)
        is not distinct from (excluded.payout_id,excluded.source,excluded.stripe_type,excluded.amount,excluded.fee,excluded.net);
  get diagnostics n=row_count;
  if n<>jsonb_array_length(p_statement->'lines') or
     (select count(*)<>n or sum(net)<>b.amount from actv_payments.sandbox_platform_lines where payout_id=b.payout_id)
    then raise check_violation; end if;
end $$;

create function public.actv_sandbox_platform_deposit(p_operator uuid,p_payout text,p_reference text,p_amount bigint)
returns void language plpgsql security definer set search_path='' as $$
declare ref text:=lower(trim(p_reference));
begin
  if actv_payments.is_manager(p_operator) is not true then raise insufficient_privilege; end if;
  if ref is null or ref !~ '^[a-z0-9][a-z0-9_./-]{2,119}$' or p_amount is null or p_amount<=0 then
    raise invalid_parameter_value;
  end if;
  update actv_payments.sandbox_platform_batches
    set bank_reference=ref,bank_amount=p_amount,bank_actor=coalesce(bank_actor,p_operator),bank_at=coalesce(bank_at,now())
    where payout_id=p_payout and state='paid'
    and (bank_reference is null or (bank_reference=ref and bank_amount=p_amount));
  if not found then raise check_violation; end if;
end $$;
revoke all on function public.actv_sandbox_platform_statement(uuid,jsonb),
  public.actv_sandbox_platform_deposit(uuid,text,text,bigint) from public,anon,authenticated;
grant execute on function public.actv_sandbox_platform_statement(uuid,jsonb),
  public.actv_sandbox_platform_deposit(uuid,text,text,bigint) to service_role;

-- Source-scoped report for sandbox managers. Never return guest identifiers,
-- bank references, staff details, payment credentials or other races' orders.
create function public.actv_sandbox_race_trace(p_operator uuid,p_event_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare report jsonb;
begin
  if actv_payments.is_manager(p_operator) is not true then raise insufficient_privilege; end if;
  if not exists(select 1 from actv_payments.events where event_id=p_event_id and not live_mode) then
    raise no_data_found;
  end if;
  with sales as materialized (
    select o.id,o.application_fee_amount expected,c.account_id,c.provider_payment_id,c.charge_id,c.amount,c.currency
    from actv_payments.orders o
    join actv_payments.captures c on c.order_id=o.id and
      (c.account_id,c.live_mode,c.provider_payment_id,c.amount,c.currency)=
      (o.account_id,o.live_mode,o.provider_payment_id,o.amount,o.currency)
    where o.event_id=p_event_id and not o.live_mode and o.payment_provider='stripe'
  ), movements as materialized (
    select s.id,s.account_id,s.charge_id as source,'charge' as kind,s.amount as amount,null::boolean as return_requested
    from sales s
    union all
    select s.id,s.account_id,a.reference,a.kind,-a.amount,coalesce(r.refund_application_fee,i.refund_application_fee)
    from sales s join actv_payments.adjustments a on
      (a.account_id,a.live_mode,a.payment_id,a.currency)=(s.account_id,false,s.provider_payment_id,s.currency)
    left join actv_payments.refund_requests r on (r.order_id,r.provider_refund_id)=(s.id,a.reference)
    left join actv_payments.participant_refund_requests i on (i.order_id,i.provider_refund_id)=(s.id,a.reference)
    where (a.kind='refund' and a.state='succeeded') or a.kind='dispute'
  ), related as materialized (
    select l.* from actv_payments.sandbox_seller_lines l
    join sales s on (s.id,s.account_id)=(l.order_id,l.account_id)
  ), batches as (
    select p.*,v.selected_net,v.line_ids from
      (select account_id,payout_id,sum(net) selected_net,jsonb_agg(id order by id) line_ids
       from related group by 1,2) v
    join actv_payments.sandbox_seller_payouts p using(account_id,payout_id)
  ), seller as (
    select m.*,a.matches as match_count,
      case when a.matches=1 and a.amount=m.amount and m.kind<>'dispute' then a.principal_net end as principal_net,
      case when a.matches=0 then 'unlinked'
           when m.kind='dispute' then 'manual_review'
           when a.matches>1 then 'ambiguous'
           when a.amount<>m.amount then 'amount_mismatch'
           else 'linked' end as link_state,a.lines
    from movements m cross join lateral (
      select count(*) filter (where l.movement=m.kind) matches,
        sum(l.amount) filter(where l.movement=m.kind) amount,
        sum(l.net) filter(where l.movement=m.kind) principal_net,
        jsonb_agg(jsonb_build_object('payout_id',l.payout_id,'line_id',l.id,'movement',l.movement,
          'type',l.stripe_type,'amount',l.amount,'fee',l.fee,'net',l.net) order by l.id) lines
      from related l where l.order_id=m.id and l.source=m.source
    ) a
  ), platform as (
    select s.id order_id,s.expected,
      q.elected as fee_return_requested,
      q.unknown_policy as missing_refund_policy,
      case when q.elected and f.checked_at is null then 'unobserved'
           when q.elected and f.checked_at<q.latest then 'recheck_after_refund'
           when q.elected and r.returned=0 then 'requested_without_return'
           when q.elected then 'compare_fee_returns'
           when q.unknown_policy then 'no_local_election'
           else 'no_return_requested' end as return_review,
      f.fee_id,f.amount observed,f.balance_id,f.checked_at,
      case when f.order_id is not null then r.returned end as returned,
      case when f.balance_id is not null and r.pending=0 then f.amount-r.returned end as observed_net,
      case when f.order_id is null then 'unknown'
           when f.amount<>s.expected then 'amount_mismatch'
           when f.balance_id is null or r.pending>0 then 'balance_pending'
           else 'observed_as_of' end status,
      coalesce(r.refs,'[]'::jsonb) as fee_refunds
    from sales s left join actv_payments.sandbox_stripe_fees f
      on (f.order_id,f.account_id,f.charge_id)=(s.id,s.account_id,s.charge_id)
    cross join lateral (
      select coalesce(bool_or(m.return_requested),false) elected,
        coalesce(bool_or(m.return_requested is null),false) unknown_policy,
        max(a.recorded_at) latest
      from movements m join actv_payments.adjustments a
        on (a.account_id,a.live_mode,a.reference)=(m.account_id,false,m.source)
      where m.id=s.id and m.kind='refund'
    ) q
    cross join lateral (
      select coalesce(sum(t.amount),0) returned,
        count(*) filter(where t.balance_id is null) pending,
        jsonb_agg(jsonb_build_object('reference',t.refund_id,'amount',t.amount,'balance_id',t.balance_id)
          order by t.refund_id) refs
      from actv_payments.sandbox_stripe_fee_returns t where t.fee_id=f.fee_id
    ) r
  ), fee_movements as (
    select f.order_id,f.balance_id,f.fee_id source,f.amount gross,'application_fee' kind
    from actv_payments.sandbox_stripe_fees f join sales s on s.id=f.order_id
    union all
    select f.order_id,r.balance_id,r.refund_id,-r.amount,'application_fee_refund'
    from actv_payments.sandbox_stripe_fees f join sales s on s.id=f.order_id
    join actv_payments.sandbox_stripe_fee_returns r using(fee_id)
  ), allocation as (
    select m.*,l.payout_id,l.net,l.fee,
      case when m.balance_id is null then 'balance_pending'
           when l.balance_id is null then 'statement_missing'
           when (l.source,l.amount,l.stripe_type) is distinct from (m.source,m.gross,m.kind)
             or count(*) over(partition by m.balance_id)>1 then 'conflict'
           else 'linked' end link_status
    from fee_movements m left join actv_payments.sandbox_platform_lines l using(balance_id)
  ), deposits as (
    select h.payout_id,h.amount,h.state,h.checked_at,h.bank_amount,h.bank_at,
      h.bank_amount-h.amount variance,d.selected_net,h.amount-d.selected_net other_or_unassigned,
      case when h.state<>'paid' then 'payout_reversed'
           when h.bank_amount is null then 'missing'
           when h.bank_amount<>h.amount then 'variance'
           else 'matched' end bank_status
    from actv_payments.sandbox_platform_batches h join (
      select payout_id,sum(net) selected_net from allocation where link_status='linked' group by payout_id
    ) d using(payout_id)
  )
  select jsonb_build_object(
    'event_id',p_event_id,'live_mode',false,'currency','mxn','unit','minor','as_of',statement_timestamp(),
    'rail','stripe','scope','captured_orders_only','financial_close','requires_independent_close',
    'seller_movements',coalesce((select jsonb_agg(to_jsonb(x) order by x.id,x.source) from seller x),'[]'::jsonb),
    -- Seller-level counts show statement blind spots even if no allocation
    -- yet exists for this event. Never attach these headers to the race by guess.
    'seller_import_gaps',coalesce((select jsonb_agg(jsonb_build_object(
      'account_id',s.account_id,'headers_without_lines',s.empty_count,
      'unverified_statements',s.unverified,'bank_matches_without_lines',s.match_only)
      order by s.account_id) from (
        select x.account_id,count(*) filter(where t.line_count=0) empty_count,
          count(*) filter(where t.line_count>0 and not t.fully_imported) unverified,
          count(*) filter(where t.line_count=0 and t.bank_status<>'missing') match_only
        from (select distinct account_id from sales) x
        left join actv_payments.sandbox_seller_payouts t using(account_id)
        group by x.account_id
      ) s),'[]'::jsonb),
    'seller_payouts',coalesce((select jsonb_agg(to_jsonb(p)||jsonb_build_object(
      'outside_or_unallocated_net',p.funding-p.selected_net,'funding_variance',p.funding-p.amount,
      'bank_variance',p.bank_amount-p.amount) order by p.account_id,p.payout_id) from batches p),'[]'::jsonb),
    'unlinked_charges',(select count(*) from seller where kind='charge' and link_state='unlinked'),
    'unlinked_refunds',(select count(*) from seller where kind='refund' and link_state='unlinked'),
    'platform_fees',coalesce((select jsonb_agg(to_jsonb(x) order by x.order_id) from platform x),'[]'::jsonb),
    'capture_total',coalesce((select sum(amount) from sales),0),
    'refund_total',coalesce((select -sum(amount) from seller where kind='refund'),0),
    'seller_unresolved',(select count(*) from seller where link_state<>'linked'),
    'commission_unresolved',(select count(*) from platform where status<>'observed_as_of'
      or return_review not in ('no_return_requested','compare_fee_returns')),
    'seller_net_in_imports',(select sum(selected_net) from batches),
    'expected_fee_total',coalesce((select sum(expected) from platform),0),
    'missing_fee_observations',(select count(*) from platform where observed is null),
    'platform_net_as_observed',(select case when count(*)=count(observed_net) then sum(observed_net) end from platform),
    'fee_returns_observed',(select case when count(*)=count(returned) then sum(returned) end from platform),
    'platform_movements',coalesce((select jsonb_agg(to_jsonb(a) order by a.source) from allocation a),'[]'::jsonb),
    'platform_payouts',coalesce((select jsonb_agg(to_jsonb(d) order by d.payout_id) from deposits d),'[]'::jsonb),
    'platform_unlinked',(select count(*) from allocation where link_status<>'linked'),
    'platform_net_in_matched_batches',(select sum(selected_net) from deposits where bank_status='matched'),
    -- Only return a race total when every observed platform movement has bank support.
    'platform_bank_amount',case when exists(select from allocation)
      and not exists(select from platform where observed_net is null or status<>'observed_as_of'
        or return_review not in ('no_return_requested','compare_fee_returns'))
      and not exists(select from allocation where link_status<>'linked')
      and not exists(select from deposits where bank_status<>'matched')
      then (select sum(selected_net) from deposits) end
  ) into report;
  return report;
end $$;

revoke all on function public.actv_sandbox_payout_page(text,text,jsonb,integer),
  public.actv_sandbox_race_trace(uuid,uuid),public.actv_sandbox_save_commission(uuid,uuid,jsonb)
  from public,anon,authenticated;
grant execute on function public.actv_sandbox_payout_page(text,text,jsonb,integer),
  public.actv_sandbox_race_trace(uuid,uuid),public.actv_sandbox_save_commission(uuid,uuid,jsonb)
  to service_role;

notify pgrst,'reload schema';
commit;
