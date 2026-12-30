begin;

-- A cashier may correct a proposed amount only while still holding no money.
-- Preserve the original custody timestamp and every amount as immutable evidence.
create function public.actv_change_cash_tender(
 p_order_id uuid, p_shift_id uuid, p_previous bigint, p_received bigint,
 p_expected_prepared_at timestamptz, p_no_cash_received boolean
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 o actv_payments.orders;
 s actv_payments.shifts;
 t actv_payments.cash_tender_intents;
begin
 perform pg_advisory_xact_lock(20261126,12100);
 select * into strict o from actv_payments.orders where id=p_order_id for update;
 if auth.uid() is null or o.channel<>'cash' or o.operator is distinct from auth.uid()
    or not coalesce(actv_payments.can_sell(auth.uid(),o.event_id),false)
 then raise insufficient_privilege; end if;
 if p_no_cash_received is not true then
   raise exception 'Si recibiste dinero, consulta a administración antes de continuar.';
 end if;
 select * into t from actv_payments.cash_tender_intents where order_id=o.id for update;
 if not found or t.state<>'prepared' or t.prepared_by<>auth.uid() or t.shift_id is distinct from p_shift_id
    or t.tendered is distinct from p_previous or t.prepared_at is distinct from p_expected_prepared_at
    or o.state<>'pending' or exists(select from actv_payments.captures where order_id=o.id)
 then raise exception 'La recepción cambió. Consulta el estado antes de cobrar.' using errcode='PT409'; end if;
 perform 1 from actv_payments.sales_control where singleton and not paused for share;
 if not found or exists(select from actv_payments.event_lifecycle l where l.event_id=o.event_id
        and (l.sales_paused or l.phase<>'scheduled'))
 then raise exception 'Ventas pausadas. No recibas efectivo.'; end if;
 select * into strict s from actv_payments.shifts where id=p_shift_id for update;
 if s.operator is distinct from auth.uid() or s.closed_at is not null or s.live_mode is distinct from o.live_mode
 then raise exception 'Turno cerrado o incompatible'; end if;
 if o.expires_at<=clock_timestamp() then raise exception 'Pedido vencido o cerrado'; end if;
 if p_received is null or p_received<o.amount or p_received>100000000 then
   raise exception 'Efectivo insuficiente o inválido';
 end if;
 -- Legacy confirmation identifies intent by (order,shift,tendered). Never
 -- let an old confirmation match again after A -> B -> A.
 if p_received=p_previous or exists(select from actv_payments.cash_custody_audit a
     where a.order_id=o.id and a.action='prepared' and a.amount=p_received)
 then raise exception 'Importe ya preparado para esta orden. Solicita revisión antes de cobrar.'; end if;
 update actv_payments.cash_tender_intents set tendered=p_received where order_id=o.id returning * into t;
 insert into actv_payments.cash_custody_audit(order_id,shift_id,actor,action,amount,reason)
 values(o.id,s.id,auth.uid(),'prepared',p_received,
   'Cambio de billete antes de recibir efectivo. Importe anterior en centavos: '||p_previous);
 return to_jsonb(t)||jsonb_build_object('collection_allowed',true);
end $$;
revoke all on function public.actv_change_cash_tender(uuid,uuid,bigint,bigint,timestamptz,boolean)
 from public,anon,authenticated,service_role;
grant execute on function public.actv_change_cash_tender(uuid,uuid,bigint,bigint,timestamptz,boolean) to authenticated;

commit;
