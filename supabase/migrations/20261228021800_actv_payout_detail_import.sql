begin;

-- Historical rows remain unverified: a paid header or matching sum alone
-- cannot prove that the last page of movements was received.
alter table actv_payments.settlements
  add column automatic boolean,
  add column detail_verified_at timestamptz;

create function actv_payments.invalidate_payout_detail()
returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='UPDATE' and old is not distinct from new then return null; end if;
  if tg_op<>'INSERT' then
    update actv_payments.settlements set detail_verified_at=null
    where (account_id,live_mode,payout_id)=(old.account_id,old.live_mode,old.payout_id)
      and detail_verified_at is not null;
  end if;
  if tg_op<>'DELETE' then
    update actv_payments.settlements set detail_verified_at=null
    where (account_id,live_mode,payout_id)=(new.account_id,new.live_mode,new.payout_id)
      and detail_verified_at is not null;
  end if;
  return null;
end $$;

revoke all on function actv_payments.invalidate_payout_detail() from public,anon,authenticated,service_role;
create trigger invalidate_payout_detail after insert or update or delete on actv_payments.settlement_lines
  for each row execute function actv_payments.invalidate_payout_detail();

create function public.actv_record_payout_import(
  p_account_id text,p_live_mode boolean,p_payout_id text,p_amount bigint,p_currency text,p_state text,
  p_lines jsonb,p_automatic boolean,p_final_count integer,p_final_net bigint)
returns void language plpgsql security definer set search_path='' as $$
declare
  saved_count bigint;
  saved_net numeric;
  wrong_currency boolean;
begin
  if p_automatic is null or (p_final_count is null)<>(p_final_net is null)
    or p_final_count<0 or (not p_automatic and p_final_count is not null) then
    raise exception 'Invalid payout import' using errcode='22023';
  end if;
  -- This locks the payout header through this transaction. Existing
  -- senders still use the original RPC and invalidate changed detail.
  perform public.actv_record_settlement(p_account_id,p_live_mode,p_payout_id,p_amount,p_currency,p_state,p_lines);
  update actv_payments.settlements
  set automatic=p_automatic,
      detail_verified_at=case when p_automatic then detail_verified_at end
  where (account_id,live_mode,payout_id)=(p_account_id,p_live_mode,p_payout_id);
  if not found or p_final_count is null then return; end if;
  select count(*),coalesce(sum(net),0),coalesce(bool_or(currency<>lower(p_currency)),false)
    into saved_count,saved_net,wrong_currency from actv_payments.settlement_lines
    where (account_id,live_mode,payout_id)=(p_account_id,p_live_mode,p_payout_id);
  if saved_count<>p_final_count or saved_net<>p_final_net or wrong_currency then
    raise exception 'Payout detail and provider enumeration differ' using errcode='23514';
  end if;
  update actv_payments.settlements set detail_verified_at=now()
    where (account_id,live_mode,payout_id)=(p_account_id,p_live_mode,p_payout_id);
end $$;

revoke all on function public.actv_record_payout_import(text,boolean,text,bigint,text,text,jsonb,boolean,integer,bigint)
  from public,anon,authenticated;
grant execute on function public.actv_record_payout_import(text,boolean,text,bigint,text,text,jsonb,boolean,integer,bigint)
  to service_role;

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
      'amount',s.amount,'currency',s.currency,
      'detail_state',case when s.detail_verified_at is not null then 'complete'
        when s.automatic is false then 'manual' when s.automatic is true then 'incomplete' else 'unverified' end,
      'detail_line_count',l.line_count,
      'lines_total',case when s.detail_verified_at is not null then coalesce(l.total,0) end,
      'variance',case when s.detail_verified_at is not null then coalesce(l.total,0)-s.amount end,
      'unmatched_charge_lines',case when s.detail_verified_at is not null then l.unmatched end,'bank_reference',s.bank_reference,'bank_amount',s.bank_amount,
      'bank_variance',s.bank_amount-s.amount) order by s.recorded_at desc)
      from actv_payments.settlements s
      cross join lateral (select count(*) as line_count,sum(x.net) as total,count(*) filter (where x.source like 'ch_%' and c.order_id is null) as unmatched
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

notify pgrst,'reload schema';
commit;
