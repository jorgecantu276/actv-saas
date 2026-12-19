begin;

-- A preparation is a custody marker, not a capture. It survives a lost response,
-- reservation expiry, station restart, and operator revocation.
create table actv_payments.cash_tender_intents (
  order_id uuid primary key references actv_payments.orders(id),
  shift_id uuid references actv_payments.shifts(id),
  tendered bigint check(tendered is null or tendered between 1 and 100000000),
  prepared_by uuid not null,
  prepared_at timestamptz not null default clock_timestamp(),
  state text not null default 'prepared' check(state in ('prepared','captured','retained','not_received','returned'))
);
create table actv_payments.cash_custody_audit (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references actv_payments.orders(id),
  shift_id uuid references actv_payments.shifts(id),
  actor uuid not null,
  action text not null check(action in ('prepared','captured','retained','not_received','returned','emergency_close','refund_prepared','refund_confirmed','refund_canceled')),
  amount bigint,
  reason text not null,
  recorded_at timestamptz not null default clock_timestamp()
);
create trigger actv_cash_custody_audit_immutable before update or delete on actv_payments.cash_custody_audit
for each row execute function actv_payments.guard_registration_audit();
alter table actv_payments.cash_tender_intents enable row level security;
alter table actv_payments.cash_custody_audit enable row level security;
revoke all on actv_payments.cash_tender_intents,actv_payments.cash_custody_audit from public,anon,authenticated,service_role;
create index on actv_payments.cash_tender_intents(shift_id) where state in ('prepared','retained');

-- A shift may only handle one mode. Old empty shifts remain unbound; old mixed
-- shifts remain visible for reconciliation but cannot accept further movements.
alter table actv_payments.shifts add column live_mode boolean;
create function actv_payments.bind_cash_shift(p_shift uuid,p_mode boolean) returns void
language plpgsql security definer set search_path='' as $$
declare s actv_payments.shifts;
begin
 select * into strict s from actv_payments.shifts where id=p_shift for update;
 if s.closed_at is not null or p_mode is null or (s.live_mode is not null and s.live_mode is distinct from p_mode)
 or exists(select 1 from actv_payments.captures where shift_id=p_shift and live_mode is distinct from p_mode)
 or exists(select 1 from actv_payments.cash_refund_movements m join actv_payments.participant_refund_requests r on r.id=m.request_id
 join actv_payments.orders o on o.id=r.order_id where m.shift_id=p_shift and o.live_mode is distinct from p_mode)
 then raise exception 'Turno cerrado o correspondiente a otro entorno'; end if;
 if s.live_mode is null then update actv_payments.shifts set live_mode=p_mode where id=p_shift; end if;
end $$;
revoke all on function actv_payments.bind_cash_shift(uuid,boolean) from public,anon,authenticated,service_role;

create function public.actv_prepare_cash_tender(p_order_id uuid,p_shift_id uuid,p_received bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o actv_payments.orders; s actv_payments.shifts; t actv_payments.cash_tender_intents;
begin
 perform pg_advisory_xact_lock(20261126,12100);
 select * into strict o from actv_payments.orders where id=p_order_id for update;
 if auth.uid() is null or o.channel<>'cash' or o.operator<>auth.uid() or not actv_payments.can_sell(auth.uid(),o.event_id)
 then raise insufficient_privilege; end if;
 select * into t from actv_payments.cash_tender_intents where order_id=o.id;
 if found then
  if (t.shift_id,t.tendered) is distinct from (p_shift_id,p_received) then raise exception 'Recepción preparada con otros datos'; end if;
  return to_jsonb(t);
 end if;
 if o.state<>'pending' or o.expires_at<=clock_timestamp() then raise exception 'Pedido vencido o cerrado'; end if;
 select * into strict s from actv_payments.shifts where id=p_shift_id for update;
 if s.operator<>auth.uid() or s.closed_at is not null then raise exception 'Caja no abierta'; end if;
 if p_received is null or p_received<o.amount or p_received>100000000 then raise exception 'Efectivo insuficiente o inválido'; end if;
 perform actv_payments.bind_cash_shift(s.id,o.live_mode);
 insert into actv_payments.cash_tender_intents(order_id,shift_id,tendered,prepared_by) values(o.id,s.id,p_received,auth.uid()) returning * into t;
 insert into actv_payments.cash_custody_audit(order_id,shift_id,actor,action,amount,reason)
 values(o.id,s.id,auth.uid(),'prepared',p_received,'Recepción autorizada; efectivo aún por confirmar');
 return to_jsonb(t);
end $$;

-- Preserve the exact legacy paid-order retry. For a prepared order, the tender
-- and shift cannot be changed, and a resolved incident cannot become a capture.
create or replace function public.actv_confirm_cash(p_order_id uuid,p_shift_id uuid,p_received bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o actv_payments.orders; s actv_payments.shifts; c actv_payments.captures; t actv_payments.cash_tender_intents;
begin
 perform pg_advisory_xact_lock(20261126,12100);
 select * into strict o from actv_payments.orders where id=p_order_id for update;
 if o.channel<>'cash' or auth.uid() is null or o.operator<>auth.uid() or not actv_payments.can_sell(auth.uid(),o.event_id)
 then raise insufficient_privilege; end if;
 select * into c from actv_payments.captures where order_id=o.id;
 if found then
  if c.shift_id is distinct from p_shift_id or c.tendered is distinct from p_received then raise exception 'El pago ya está registrado con otros datos'; end if;
  return actv_payments.order_json(o.id);
 end if;
 if o.state<>'pending' or o.expires_at<=clock_timestamp() then raise exception 'Pedido vencido o cerrado'; end if;
 select * into strict s from actv_payments.shifts where id=p_shift_id for update;
 if s.operator<>auth.uid() or s.closed_at is not null then raise exception 'Caja no abierta'; end if;
 if p_received is null or p_received<o.amount or p_received>100000000 then raise exception 'Efectivo insuficiente o inválido'; end if;
 select * into t from actv_payments.cash_tender_intents where order_id=o.id;
 if not found then raise exception 'Prepara la recepción antes de recibir efectivo'; end if;
 if (t.state<>'prepared' or t.shift_id is distinct from s.id or t.tendered is distinct from p_received) then raise exception 'Recepción requiere revisión; no cobrar de nuevo'; end if;
 perform actv_payments.bind_cash_shift(s.id,o.live_mode);
 insert into actv_payments.captures(order_id,live_mode,shift_id,tendered,amount,currency) values(o.id,o.live_mode,s.id,p_received,o.amount,o.currency);
 update actv_payments.cash_tender_intents set state='captured' where order_id=o.id;
 insert into actv_payments.cash_custody_audit(order_id,shift_id,actor,action,amount,reason) values(o.id,s.id,auth.uid(),'captured',p_received,'Efectivo recibido confirmado');
 return actv_payments.issue(o.id);
end $$;

create or replace function public.actv_cancel_cash(p_order_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(20261126,12100);
 if actv_payments.role(auth.uid()) is null then raise insufficient_privilege; end if;
 if exists(select 1 from actv_payments.cash_tender_intents t join actv_payments.orders o on o.id=t.order_id
  where t.order_id=p_order_id and o.operator=auth.uid() and t.state in ('prepared','retained')) then
  raise exception 'Recepción pendiente: requiere resolución por administrador'; end if;
 update actv_payments.orders set state='closed' where id=p_order_id and channel='cash' and operator=auth.uid()
 and actv_payments.can_sell(auth.uid(),event_id) and state='pending'
 and not exists(select 1 from actv_payments.captures where order_id=p_order_id);
 return public.actv_staff_order_status(p_order_id);
end $$;

-- The manager's decision records physical observations explicitly. Retained
-- cash remains an unresolved liability, never an invented capture or folio.
create function public.actv_resolve_cash_tender(p_order_id uuid,p_resolution text,p_amount bigint,p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o actv_payments.orders; t actv_payments.cash_tender_intents;
begin
 perform pg_advisory_xact_lock(20261126,12100);
 if not actv_payments.is_manager(auth.uid()) then raise insufficient_privilege; end if;
 if p_resolution not in ('not_received','returned','retained') or length(trim(coalesce(p_reason,''))) not between 3 and 500
 or p_amount is null or p_amount not between 0 and 100000000 or ((p_resolution='not_received') is distinct from (p_amount=0)) then
  raise exception 'Indica el resultado físico, importe y motivo'; end if;
 select * into strict o from actv_payments.orders where id=p_order_id for update;
 if o.channel<>'cash' or exists(select 1 from actv_payments.captures where order_id=o.id) then raise exception 'Orden no disponible para esta resolución'; end if;
 select * into t from actv_payments.cash_tender_intents where order_id=o.id;
 if found and t.state in ('not_received','returned') then
  if t.state=p_resolution and exists(select 1 from actv_payments.cash_custody_audit where order_id=o.id and action=p_resolution and amount=p_amount and reason=trim(p_reason)) then return actv_payments.order_json(o.id); end if;
  raise exception 'Orden ya resuelta con otros datos';
 end if;
 if o.state<>'pending' then raise exception 'Orden no pendiente'; end if;
 if t.state='captured' then raise exception 'Efectivo capturado'; end if;
 if t.tendered is not null and p_amount>t.tendered then raise exception 'Importe superior a la recepción preparada'; end if;
 if t.state='retained' and p_resolution='retained' and exists(select 1 from actv_payments.cash_custody_audit where order_id=o.id and action='retained' and amount=p_amount and reason=trim(p_reason)) then return actv_payments.order_json(o.id); end if;
 if t.state='retained' and p_resolution='not_received' then raise exception 'Se registró efectivo retenido; confirma la devolución real'; end if;
 if t.state='retained' and p_resolution='returned' and p_amount is distinct from
  (select amount from actv_payments.cash_custody_audit where order_id=o.id and action='retained' order by recorded_at desc,id desc limit 1)
 then raise exception 'Confirma la devolución de todo el efectivo retenido'; end if;
 if t.order_id is null then
  insert into actv_payments.cash_tender_intents(order_id,prepared_by,state) values(o.id,auth.uid(),p_resolution);
 else update actv_payments.cash_tender_intents set state=p_resolution where order_id=o.id; end if;
 insert into actv_payments.cash_custody_audit(order_id,shift_id,actor,action,amount,reason) values(o.id,t.shift_id,auth.uid(),p_resolution,p_amount,trim(p_reason));
 if p_resolution<>'retained' then update actv_payments.orders set state='closed' where id=o.id; end if;
 return actv_payments.order_json(o.id);
end $$;

-- A replacement cashier may verify the original order's state without getting
-- the ability to capture or cancel another operator's cash transaction.
create function public.actv_cash_incident_status(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 select jsonb_build_object('order_id',o.id,'state',o.state,'amount',o.amount,'race',e.nombre_carrera,
  'expires_at',o.expires_at,'custody',t.state,'tendered',t.tendered,'shift_id',t.shift_id)
 into result from actv_payments.orders o join public.eventos e on e.id=o.event_id left join actv_payments.cash_tender_intents t on t.order_id=o.id
 where o.id=p_order_id and o.channel='cash' and actv_payments.can_sell(auth.uid(),o.event_id);
 if result is null then raise insufficient_privilege; end if;
 return result;
end $$;

create function public.actv_cash_incident_desk() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not actv_payments.is_manager(auth.uid()) then raise insufficient_privilege; end if;
 return jsonb_build_object('orders',coalesce((select jsonb_agg(jsonb_build_object('order_id',o.id,'race',e.nombre_carrera,'amount',o.amount,'expires_at',o.expires_at,'live_mode',o.live_mode,'operator',o.operator,'operator_name',(select p.nombre_completo from public.perfiles p where p.id=o.operator),'custody',t.state,'tendered',t.tendered,'shift_id',t.shift_id) order by o.created_at,o.id)
 from actv_payments.orders o join public.eventos e on e.id=o.event_id left join actv_payments.cash_tender_intents t on t.order_id=o.id
 where o.channel='cash' and o.state='pending' and not exists(select 1 from actv_payments.captures where order_id=o.id)),'[]'::jsonb),
 'shifts',coalesce((select jsonb_agg(actv_payments.shift_json(s.id)||jsonb_build_object('operator',s.operator,'operator_name',(select p.nombre_completo from public.perfiles p where p.id=s.operator),'live_mode',s.live_mode) order by s.opened_at,s.id) from actv_payments.shifts s where closed_at is null),'[]'::jsonb));
end $$;

-- Refund reservation also survives a tab loss, and consumes available drawer
-- balance before any physical disbursement is permitted.
create table actv_payments.cash_refund_preparations (
 request_id uuid primary key references actv_payments.participant_refund_requests(id),
 shift_id uuid not null references actv_payments.shifts(id),
 prepared_by uuid not null,
 prepared_at timestamptz not null default clock_timestamp()
);
alter table actv_payments.cash_refund_preparations enable row level security;
revoke all on actv_payments.cash_refund_preparations from public,anon,authenticated,service_role;
create trigger actv_cash_refund_preparations_immutable before update or delete on actv_payments.cash_refund_preparations for each row execute function actv_payments.guard_registration_audit();

create function public.actv_prepare_cash_refund(p_order uuid,p_request uuid,p_items uuid[],p_reason text,p_participant_scoped boolean,p_shift uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o actv_payments.orders; s actv_payments.shifts; j jsonb; q actv_payments.cash_refund_preparations;
begin
 perform pg_advisory_xact_lock(20261126,12100);
 if not actv_payments.is_manager(auth.uid()) then raise insufficient_privilege; end if;
 select * into strict o from actv_payments.orders where id=p_order for update;
 if o.channel<>'cash' then raise exception 'No es efectivo'; end if;
 j:=public.actv_begin_participant_refund(auth.uid(),o.live_mode,p_order,p_request,p_items,p_reason,false,p_participant_scoped);
 select * into q from actv_payments.cash_refund_preparations where request_id=p_request;
 if found then
  if q.shift_id<>p_shift then raise exception 'Solicitud registrada en otro turno'; end if;
  return j;
 end if;
 if j->>'status' not in ('requested','pending') then raise exception 'Solicitud ya concluida'; end if;
 select * into strict s from actv_payments.shifts where id=p_shift for update;
 if s.operator<>auth.uid() or s.closed_at is not null then raise exception 'Caja no disponible'; end if;
 perform actv_payments.bind_cash_shift(s.id,o.live_mode);
 if s.opening+(select coalesce(sum(amount),0) from actv_payments.captures where shift_id=s.id)
 -(select coalesce(sum(amount),0) from actv_payments.cash_refund_movements where shift_id=s.id)
 -(select coalesce(sum(r.amount),0) from actv_payments.cash_refund_preparations f join actv_payments.participant_refund_requests r on r.id=f.request_id where f.shift_id=s.id and r.status in ('requested','pending','requires_action')) < (j->>'amount')::bigint then raise exception 'Efectivo libre insuficiente en caja'; end if;
 insert into actv_payments.cash_refund_preparations(request_id,shift_id,prepared_by) values(p_request,s.id,auth.uid());
 insert into actv_payments.cash_custody_audit(order_id,shift_id,actor,action,amount,reason) values(o.id,s.id,auth.uid(),'refund_prepared',(j->>'amount')::bigint,trim(p_reason));
 return j;
end $$;

-- Existing successful requests can still be replayed, but any new physical
-- disbursement must use the separately committed preparation.
create or replace function public.actv_cash_participant_refund(p_order uuid,p_request uuid,p_items uuid[],p_reason text,p_participant_scoped boolean,p_shift uuid,p_disbursed boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o actv_payments.orders; s actv_payments.shifts; j jsonb; q actv_payments.cash_refund_preparations;
begin
 perform pg_advisory_xact_lock(20261126,12100);
 if not actv_payments.is_manager(auth.uid()) or p_disbursed is distinct from true then raise insufficient_privilege; end if;
 select * into strict o from actv_payments.orders where id=p_order for update;
 if o.channel<>'cash' then raise exception 'No es efectivo'; end if;
 j:=public.actv_begin_participant_refund(auth.uid(),o.live_mode,p_order,p_request,p_items,p_reason,false,p_participant_scoped);
 if exists(select 1 from actv_payments.cash_refund_movements where request_id=p_request and shift_id=p_shift) then return j; end if;
 select * into q from actv_payments.cash_refund_preparations where request_id=p_request;
 if not found or q.shift_id<>p_shift or j->>'status' not in ('requested','pending','requires_action') then raise exception 'Prepara la devolución antes de entregar efectivo'; end if;
 select * into strict s from actv_payments.shifts where id=p_shift for update;
 if s.closed_at is not null then raise exception 'Caja no disponible'; end if;
 insert into actv_payments.cash_refund_movements values(p_request,p_shift,(j->>'amount')::bigint,auth.uid(),now());
 update actv_payments.participant_refund_requests set status='succeeded',observed_at=now() where id=p_request;
 perform actv_payments.refresh_eligibility(p_order);
 insert into actv_payments.cash_custody_audit(order_id,shift_id,actor,action,amount,reason) values(o.id,s.id,auth.uid(),'refund_confirmed',(j->>'amount')::bigint,trim(p_reason));
 return j||jsonb_build_object('status','succeeded');
end $$;

-- Recover a prepared refund from any manager station, with explicit physical
-- outcome, without making the operator submit a new request or hand cash twice.
create function public.actv_resolve_prepared_cash_refund(p_request uuid,p_disbursed boolean,p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r actv_payments.participant_refund_requests; q actv_payments.cash_refund_preparations; s actv_payments.shifts; o actv_payments.orders;
begin
 perform pg_advisory_xact_lock(20261126,12100);
 if not actv_payments.is_manager(auth.uid()) then raise insufficient_privilege; end if;
 if p_disbursed is null or length(trim(coalesce(p_reason,''))) not between 3 and 500 then raise exception 'Registra el resultado físico y motivo'; end if;
 select * into strict q from actv_payments.cash_refund_preparations where request_id=p_request;
 select * into strict r from actv_payments.participant_refund_requests where id=p_request;
 select * into strict o from actv_payments.orders where id=r.order_id for update;
 if (r.status='succeeded' and p_disbursed) or (r.status='canceled' and not p_disbursed) then return jsonb_build_object('status',r.status); end if;
 if r.status not in ('requested','pending','requires_action') or o.channel<>'cash' then raise exception 'Solicitud ya concluida con otro resultado'; end if;
 select * into strict s from actv_payments.shifts where id=q.shift_id for update;
 if s.closed_at is not null then raise exception 'Turno ya cerrado'; end if;
 if p_disbursed then
  insert into actv_payments.cash_refund_movements values(r.id,s.id,r.amount,auth.uid(),now());
  update actv_payments.participant_refund_requests set status='succeeded',observed_at=now() where id=r.id;
 else update actv_payments.participant_refund_requests set status='canceled',observed_at=now() where id=r.id; end if;
 perform actv_payments.refresh_eligibility(o.id);
 insert into actv_payments.cash_custody_audit(order_id,shift_id,actor,action,amount,reason)
 values(o.id,s.id,auth.uid(),case when p_disbursed then 'refund_confirmed' else 'refund_canceled' end,case when p_disbursed then r.amount else 0 end,trim(p_reason));
 return jsonb_build_object('status',case when p_disbursed then 'succeeded' else 'canceled' end);
end $$;

create function public.actv_prepared_cash_refunds(p_order uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not actv_payments.is_manager(auth.uid()) then raise insufficient_privilege; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('request_id',r.id,'order_id',r.order_id,'shift_id',q.shift_id,'amount',r.amount,'race',e.nombre_carrera,'prepared_at',q.prepared_at) order by q.prepared_at,r.id)
 from actv_payments.cash_refund_preparations q join actv_payments.participant_refund_requests r on r.id=q.request_id join actv_payments.orders o on o.id=r.order_id join public.eventos e on e.id=o.event_id
 where r.status in ('requested','pending','requires_action') and (p_order is null or r.order_id=p_order)),'[]'::jsonb);
end $$;

create function actv_payments.close_cash_shift(p_shift_id uuid,p_counted bigint,p_reason text,p_emergency boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s actv_payments.shifts;
begin
 perform pg_advisory_xact_lock(20261126,12100);
 select * into strict s from actv_payments.shifts where id=p_shift_id for update;
 if p_emergency then
  if not actv_payments.is_manager(auth.uid()) then raise insufficient_privilege; end if;
  if length(trim(coalesce(p_reason,''))) not between 3 and 500 then raise exception 'Registra un motivo de cierre'; end if;
 elsif actv_payments.role(auth.uid()) is null or s.operator<>auth.uid() then raise insufficient_privilege; end if;
 if p_counted is null or p_counted not between 0 and 100000000 then raise exception 'Conteo inválido'; end if;
 if s.closed_at is not null then
  if s.counted<>p_counted then raise exception 'Corte ya registrado'; end if;
  return actv_payments.shift_json(s.id);
 end if;
 if exists(select 1 from actv_payments.cash_tender_intents where shift_id=s.id and state in ('prepared','retained'))
 or exists(select 1 from actv_payments.cash_refund_preparations q join actv_payments.participant_refund_requests r on r.id=q.request_id where q.shift_id=s.id and r.status in ('requested','pending','requires_action')) then raise exception 'Resuelve recepciones y devoluciones pendientes antes del corte'; end if;
 if p_emergency and exists(select 1 from actv_payments.orders o where o.operator=s.operator and o.channel='cash' and o.state='pending' and o.created_at>=s.opened_at and not exists(select 1 from actv_payments.captures c where c.order_id=o.id)) then raise exception 'Resuelve las órdenes pendientes del operador antes del corte'; end if;
 update actv_payments.shifts set closed_at=now(),counted=p_counted,expected=(actv_payments.shift_json(s.id)->>'expected')::bigint where id=s.id;
 if p_emergency then insert into actv_payments.cash_custody_audit(shift_id,actor,action,amount,reason) values(s.id,auth.uid(),'emergency_close',p_counted,trim(p_reason)); end if;
 return actv_payments.shift_json(s.id);
end $$;
create or replace function public.actv_close_shift(p_shift_id uuid,p_counted bigint) returns jsonb language sql security definer set search_path='' as $$ select actv_payments.close_cash_shift(p_shift_id,p_counted,null,false) $$;
create function public.actv_emergency_close_cash_shift(p_shift_id uuid,p_counted bigint,p_reason text) returns jsonb language sql security definer set search_path='' as $$ select actv_payments.close_cash_shift(p_shift_id,p_counted,p_reason,true) $$;
revoke all on function actv_payments.close_cash_shift(uuid,bigint,text,boolean) from public,anon,authenticated,service_role;
revoke all on function public.actv_prepare_cash_tender(uuid,uuid,bigint),public.actv_resolve_cash_tender(uuid,text,bigint,text),public.actv_cash_incident_status(uuid),public.actv_cash_incident_desk(),public.actv_prepare_cash_refund(uuid,uuid,uuid[],text,boolean,uuid),public.actv_resolve_prepared_cash_refund(uuid,boolean,text),public.actv_prepared_cash_refunds(uuid),public.actv_emergency_close_cash_shift(uuid,bigint,text) from public,anon,service_role;
grant execute on function public.actv_prepare_cash_tender(uuid,uuid,bigint),public.actv_resolve_cash_tender(uuid,text,bigint,text),public.actv_cash_incident_status(uuid),public.actv_cash_incident_desk(),public.actv_prepare_cash_refund(uuid,uuid,uuid[],text,boolean,uuid),public.actv_resolve_prepared_cash_refund(uuid,boolean,text),public.actv_prepared_cash_refunds(uuid),public.actv_emergency_close_cash_shift(uuid,bigint,text) to authenticated;
-- Caja displays the immutable accepted snapshot before initiating a new payment.
-- Scope to the original seller with current race permission, and expose only review fields.
create function public.actv_staff_order_review(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare o actv_payments.orders;
begin
 select * into o from actv_payments.orders where id=p_order_id and operator=auth.uid()
 and channel in ('cash','terminal') and actv_payments.can_sell(auth.uid(),event_id);
 if not found then raise insufficient_privilege; end if;
 return (select jsonb_build_object('complete',count(*)>0 and bool_and(i.accepted_snapshot is not null),
  'amount',o.amount,'items',coalesce(jsonb_agg(jsonb_build_object('id',i.id,
    'participant_name',concat_ws(' ',i.accepted_snapshot#>>'{participant,nombre}',i.accepted_snapshot#>>'{participant,apellido}'),
    'shirt_size',i.accepted_snapshot#>>'{participant,talla_playera}',
    'package',i.accepted_snapshot#>>'{package,name}','amount',i.amount) order by i.number),'[]'::jsonb))
 from actv_payments.items i where i.order_id=o.id);
end $$;
revoke all on function public.actv_staff_order_review(uuid) from public,anon,service_role;
grant execute on function public.actv_staff_order_review(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
