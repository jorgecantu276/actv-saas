'use client';
import MercadoPagoRefundRecovery from './MercadoPagoRefundRecovery';
import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/shared/supabase/client';
import { paymentFunction, mercadoPagoRefundFailureMessage } from '@/features/payments/payment-api';
import styles from './AdminPayments.module.css';

type Refund = { id: string; item_ids: string[]; amount: number; status: string; reason: string; participant_scoped: boolean; refund_application_fee: boolean };
type Detail = { id: string; channel: string; provider: string; shift: { id: string } | null;
 financial: { captured: number; refunded: number; pending: number; hold: boolean };
 items: { id: string; name: string; participant_name: string | null; number: number; registration_id: string | null;
 folio: string | null; amount: number; eligible: boolean; refunded: number; reserved: boolean }[]; requests: Refund[] };
const money = (v: number) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(v / 100);
const participantLabel = (item: Detail['items'][number]) => `${item.folio ? `Folio ${item.folio}` : `Participante ${item.number}`} · ${item.participant_name ?? 'Nombre no registrado'}`;
const refundStatus: Record<string, string> = {
 requested: 'Solicitud registrada', pending: 'Pendiente de confirmación', requires_action: 'Requiere atención',
 succeeded: 'Reembolso confirmado', failed: 'Reembolso fallido', canceled: 'Solicitud cancelada',
};
type RefundIntent = { id: string; order: string; itemIds: string[]; reason: string; participantScoped: boolean; refundCommission: boolean; channel: string; provider: string; shiftId?: string };
type RefundProps = { orderId?: string; registrationId?: string; onChanged?: () => void; readOnly?: boolean };
export default function ParticipantRefunds({ orderId, registrationId, ...props }: RefundProps) {
 return <RefundBody key={`${orderId ?? ''}:${registrationId ?? ''}`} orderId={orderId} registrationId={registrationId} {...props} />;
}
function RefundBody({ orderId, registrationId, onChanged, readOnly }: RefundProps) {
 const [data, setData] = useState<Detail | null>(null);
 const [items, setItems] = useState<string[]>([]);
 const [reason, setReason] = useState('');
 const [accessDecision, setAccessDecision] = useState<'selected' | 'review-order' | ''>('');
 const [fee, setFee] = useState(false);
 const [confirmed, setConfirmed] = useState(false);
 const [busy, setBusy] = useState(false);
 const [message, setMessage] = useState('');
 const [revision, setRevision] = useState(0);
 const [requestId, setRequestId] = useState<string | null>(null);
 const [cashResolution, setCashResolution] = useState<{ id: string; delivered: boolean } | null>(null);
 const [cashReason, setCashReason] = useState('');
 const [cashConfirmed, setCashConfirmed] = useState(false);
 const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
 const intent = useRef<RefundIntent | null>(null);
 const submitting = useRef(false);
 const refreshDetail = () => { setLoadState('loading'); setRevision(value => value + 1); };
 const clearIntent = () => { intent.current = null; setRequestId(null); setItems([]); setConfirmed(false); };
 useEffect(() => {
  const controller = new AbortController();
  void (async () => {
   try {
    const { data: value, error } = await supabase.rpc('actv_participant_refund_detail', { p_order_id: orderId ?? null, p_registration_id: registrationId ?? null }).abortSignal(controller.signal);
    if (controller.signal.aborted) return;
    if (error || !value) throw error ?? new Error('Pedido no disponible');
    setData({ ...value, items: value.items ?? [], requests: value.requests ?? [] });
    setLoadState('ready');
   } catch (failure) {
    if (controller.signal.aborted) return;
    setLoadState('error');
    if ((failure as {code?:string})?.code === '42501') setData(null);
   }
  })();
  return () => controller.abort();
 }, [orderId, registrationId, revision]);
 const fresh = loadState === 'ready' && !readOnly;
 const selectedItems = data?.items.filter(item => items.includes(item.id)) ?? [];
 const selectedAmount = selectedItems.reduce((total, item) => total + item.amount, 0);
 const recordedRequest = data?.requests.find(row => row.id === requestId);
 const endedRequest = recordedRequest && ['succeeded', 'failed', 'canceled'].includes(recordedRequest.status);
 const canStart = Boolean(data && selectedItems.length > 0 && selectedItems.length === items.length &&
  selectedItems.every(item => !item.reserved && item.refunded === 0 && item.amount > 0) &&
  accessDecision && confirmed && reason.trim().length >= 3 && data.financial.captured > 0 &&
  selectedAmount <= data.financial.captured - data.financial.refunded - data.financial.pending &&
  (data.channel !== 'cash' || data.shift));
 const canSubmit = fresh && (requestId ? !recordedRequest : canStart);
 async function submit(existing?: Refund) {
  if (!data || submitting.current || !fresh || (existing && requestId && requestId !== existing.id)) return;
  if (!existing && (!canSubmit || (requestId && !intent.current))) return;
  if (existing && !['requested', 'pending', 'requires_action'].includes(existing.status)) return;
  const prepared = intent.current ?? {
   id: existing?.id ?? crypto.randomUUID(), order: data.id,
   itemIds: existing?.item_ids ?? [...items], reason: (existing?.reason ?? reason).trim(),
   participantScoped: existing?.participant_scoped ?? accessDecision === 'selected',
   refundCommission: existing?.refund_application_fee ?? fee,
   channel: data.channel, provider: data.provider, shiftId: data.shift?.id,
  };
  if (prepared.channel === 'cash' && !prepared.shiftId) {
   setMessage('Abre una caja con fondos antes de entregar el efectivo.'); return;
  }
  intent.current = prepared;
  setRequestId(prepared.id); submitting.current = true; setBusy(true); setMessage('');
  try {
   if (prepared.channel === 'cash') {
    const { error } = await supabase.rpc('actv_prepare_cash_refund', { p_order: prepared.order, p_request: prepared.id,
     p_items: prepared.itemIds, p_reason: prepared.reason, p_participant_scoped: prepared.participantScoped,
     p_shift: prepared.shiftId });
    if (error) throw error;
   } else await paymentFunction('actv-admin-payments', { action: 'participant-refund', provider: prepared.provider,
     orderId: prepared.order, requestId: prepared.id, itemIds: prepared.itemIds, reason: prepared.reason,
     participantScoped: prepared.participantScoped, refundCommission: prepared.refundCommission, confirmed: true });
   setMessage(prepared.channel === 'cash' ? 'Salida preparada y reservada. Entrega efectivo únicamente tras verificar esta referencia; después confirma el resultado físico en el historial.' : 'Solicitud consultada. Revisa el estado en el historial.'); clearIntent(); onChanged?.();
  } catch (failure) { setMessage(mercadoPagoRefundFailureMessage(failure) ?? 'No se confirmó la solicitud. Consulta la misma referencia antes de entregar efectivo o iniciar otra devolución.'); }
  finally { refreshDetail(); submitting.current = false; setBusy(false); }
 }
 async function resolveCash() {
  if (!cashResolution || !cashConfirmed || cashReason.trim().length < 3 || submitting.current || !fresh) return;
  submitting.current = true; setBusy(true); setMessage('');
  try {
   const {error} = await supabase.rpc('actv_resolve_prepared_cash_refund', {p_request: cashResolution.id, p_disbursed: cashResolution.delivered, p_reason: cashReason});
   if (error) throw error;
   setCashResolution(null); setCashReason(''); setCashConfirmed(false); setMessage('Resultado físico registrado.'); onChanged?.();
  } catch (failure) { setMessage((failure as {message?: string})?.message ?? 'Consulta la solicitud original; no repitas la entrega física.'); }
  finally { refreshDetail(); submitting.current = false; setBusy(false); }
 }
 if (!data) return <div>
  <p role="status">{loadState === 'error' ? 'No se pudo consultar el pedido. Comprueba tu acceso e inténtalo nuevamente.' : 'Consultando participantes y reembolsos…'}</p>
  {loadState === 'error' && <button data-actv-command="secondary" type="button" onClick={refreshDetail}>Volver a consultar el pedido</button>}
 </div>;
 return <section aria-label="Reembolsos por participante" className={styles.refundForm}>
  <h3>Reembolsos por participante</h3>
  {loadState !== 'ready' && <p role="status">{loadState === 'error' ? 'No se pudo actualizar el pedido. Las acciones de devolución están pausadas.' : 'Actualizando reembolsos…'}</p>}
  {loadState === 'error' && <button data-actv-command="secondary" type="button" onClick={refreshDetail}>Volver a consultar el pedido</button>}
  <dl className={styles.refundTotals}>
   <div><dt>Cobrado</dt><dd>{money(data.financial.captured)}</dd></div>
   <div><dt>Devuelto</dt><dd>{money(data.financial.refunded)}</dd></div>
   <div><dt>Pendiente</dt><dd>{money(data.financial.pending)}</dd></div>
  </dl>
  {data.financial.hold && <p>Pedido retenido para revisión. Las devoluciones sin correspondencia y los contracargos requieren conciliación.</p>}
  <p>El importe se calcula por participante. Se conservan los lugares y el historial de asistencia.</p>
  {data.requests.length > 0 && <h4>Historial de devoluciones</h4>}
  {data.requests.map((r) => <div className={styles.refundHistory} key={r.id}><strong>{money(r.amount)} · {refundStatus[r.status] ?? r.status}</strong><p>{r.reason}</p><code>{r.id}</code>
   <ul>{data.items.filter(item => r.item_ids.includes(item.id)).map(item => <li key={item.id}>{participantLabel(item)} · {item.name} · {money(item.amount)}</li>)}</ul>
   <p>{r.participant_scoped ? 'Decisión registrada: conservar acceso de participantes no devueltos.' : 'Revisión de acceso del pedido completo.'}</p>
   {!readOnly && data.channel === 'cash' && ['requested', 'pending', 'requires_action'].includes(r.status) && <div className="space-y-3">
    <p>Confirma la salida física únicamente si la preparación original está registrada. Si ya entregaste efectivo, no lo entregues nuevamente.</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" data-actv-command="secondary" disabled={busy || !fresh} onClick={() => { setCashResolution({id:r.id,delivered:true});setCashReason('');setCashConfirmed(false); }}>Registrar resultado físico</button>
      <button type="button" data-actv-command="secondary" disabled={busy || !fresh} onClick={() => { setCashResolution({id:r.id,delivered:false});setCashReason('');setCashConfirmed(false); }}>Cancelar sin entregar efectivo</button>
    </div>
    {cashResolution?.id === r.id && <div className="space-y-2 border-t pt-3">
      <label>Motivo de la resolución (queda en el historial)<textarea required minLength={3} maxLength={500} value={cashReason} disabled={busy} onChange={event => {setCashReason(event.target.value);setCashConfirmed(false);}} /></label>
      <label className={styles.check}><input type="checkbox" checked={cashConfirmed} disabled={busy} onChange={event => setCashConfirmed(event.target.checked)} />{cashResolution.delivered ? `Confirmo que entregué ${money(r.amount)} en efectivo.` : 'Confirmo que no se entregó efectivo.'}</label>
      <button type="button" data-actv-command="primary" disabled={busy || !fresh || !cashConfirmed || cashReason.trim().length < 3} onClick={() => void resolveCash()}>{cashResolution.delivered ? 'Registrar entrega de efectivo' : 'Confirmar cancelación sin entrega'}</button>
    </div>}
   </div>}
   {!readOnly && data.channel !== 'cash' && ['requested', 'pending', 'requires_action'].includes(r.status) && <button data-actv-command="text" type="button" className={styles.iconButton}
    disabled={busy || !fresh || (requestId !== null && requestId !== r.id)} onClick={() => void submit(r)}>Recuperar esta solicitud</button>}
   {!readOnly && data.provider === 'mercadopago' && ['requested', 'pending', 'requires_action'].includes(r.status) &&
    <MercadoPagoRefundRecovery orderId={data.id} request={{ requestId: r.id }} disabled={busy || !fresh || (requestId !== null && requestId !== r.id)}
     onRecovered={() => { clearIntent(); refreshDetail(); onChanged?.(); }} />}
  </div>)}
  {readOnly ? <p>Actualiza el detalle del pago para volver a habilitar las acciones.</p> : <form method="post" onSubmit={(event) => { event.preventDefault(); if (canSubmit) void submit(); }}>
   {data.channel === 'cash' && !data.shift && <p>Para registrar una devolución en efectivo, primero abre una caja con fondos.</p>}
   <fieldset disabled={busy || !fresh || Boolean(requestId)}>
    <legend>Participantes cuyo importe se devolverá</legend>
    {data.items.map((i) => <label key={i.id} className={styles.check}><input type="checkbox" checked={items.includes(i.id)}
     disabled={i.reserved || i.refunded > 0 || i.amount <= 0} onChange={(e) => { setItems(e.target.checked ? [...items, i.id] : items.filter((id) => id !== i.id)); setConfirmed(false); }} />
     {participantLabel(i)} · {i.name} · {money(i.amount)} · {i.refunded >= i.amount ? 'Devuelto' : i.refunded > 0 ? 'Devolución parcial: requiere conciliación' : i.reserved ? 'En otra solicitud' : i.eligible ? 'Acceso vigente' : 'Acceso retenido'}</label>)}
   </fieldset>
   <p role="status"><strong>{selectedItems.length} {selectedItems.length === 1 ? 'participante' : 'participantes'} · {money(selectedAmount)} a devolver</strong></p>
   <fieldset disabled={busy || !fresh || Boolean(requestId)}>
    <legend>Acceso de los demás participantes</legend>
    <label className={styles.check}><input type="radio" name="refund-access" value="selected" checked={accessDecision === 'selected'}
     onChange={() => { setAccessDecision('selected'); setConfirmed(false); }} />Conservar el acceso de los demás participantes.</label>
    <label className={styles.check}><input type="radio" name="refund-access" value="review-order" checked={accessDecision === 'review-order'}
     onChange={() => { setAccessDecision('review-order'); setConfirmed(false); }} />Enviar el acceso del pedido completo a revisión.</label>
   </fieldset>
   <label>Motivo del reembolso (queda en el historial)<textarea required minLength={3} maxLength={500} value={reason} disabled={busy || !fresh || Boolean(requestId)} onChange={(e) => { setReason(e.target.value); setConfirmed(false); }} /></label>
   {data.channel !== 'cash' && data.provider !== 'mercadopago' && <label className={styles.check}><input type="checkbox" checked={fee} disabled={busy || !fresh || Boolean(requestId)} onChange={(e) => { setFee(e.target.checked); setConfirmed(false); }} />Solicitar a Stripe la reversión proporcional de la comisión al organizador.</label>}
   <p>{data.channel === 'cash' ? 'Primero reserva el efectivo en una caja abierta. Después de la preparación, registra el resultado físico en el historial.' :
    'El proveedor devuelve el importe al medio de pago original. La devolución queda acreditada cuando el proveedor la confirma.'}</p>
   <label className={styles.check}><input type="checkbox" checked={confirmed} disabled={busy || !fresh || Boolean(requestId)} onChange={(e) => setConfirmed(e.target.checked)} />{data.channel === 'cash' ? `Confirmo que deseo preparar ${money(selectedAmount)} en efectivo.` : `Confirmo la devolución de ${money(selectedAmount)} a la tarjeta original para los participantes seleccionados.`}</label>
   {endedRequest ? <button disabled={busy || !fresh} data-actv-command="text" className={styles.iconButton} type="button" onClick={() => {
    clearIntent(); setMessage('Consulta el estado de la solicitud anterior en el historial.');
   }}>Cerrar esta solicitud</button> : <button data-actv-command={requestId ? 'secondary' : 'confirm-danger'} className={styles.danger} type="submit" disabled={busy || !canSubmit || Boolean(recordedRequest)}>{busy ? 'Consultando…' : requestId ? 'Recuperar la misma solicitud' : data.channel === 'cash' ? 'Preparar devolución de efectivo' : 'Confirmar reembolso de participantes'}</button>}
  </form>}
  {message && <p role="status">{message}</p>}
 </section>;
}
