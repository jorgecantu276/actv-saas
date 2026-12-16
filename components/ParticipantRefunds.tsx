'use client';
import MercadoPagoRefundRecovery from './MercadoPagoRefundRecovery';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { paymentFunction } from '@/app/_pagos/api';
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
 useEffect(() => { let active = true;
  void supabase.rpc('actv_participant_refund_detail', { p_order_id: orderId ?? null, p_registration_id: registrationId ?? null })
   .then(({ data: value, error }) => {
    if (!active) return;
    if (error || !value) {
     setMessage(error?.code === '42501' ? 'Se requiere acceso de gerente para consultar reembolsos.' : 'No se pudo consultar el pedido de este folio.');
     return;
    }
    setData({ ...value, items: value.items ?? [] });
   });
  return () => { active = false; };
 }, [orderId, registrationId, revision]);
 async function submit(existing?: Refund) {
  if (!data || busy || readOnly) return;
  if (!existing && (!confirmed || !accessDecision)) return;
  if (data.channel === 'cash' && !data.shift) {
   setMessage('Abre una caja con fondos antes de entregar el efectivo.');
   return;
  }
  const id = existing?.id ?? requestId ?? crypto.randomUUID();
  setRequestId(id); setBusy(true); setMessage('');
  try {
   if (data.channel === 'cash') {
    if (!data.shift) throw new Error('Abre una caja antes de entregar el efectivo.');
    const { error } = await supabase.rpc('actv_cash_participant_refund', { p_order: data.id, p_request: id,
     p_items: existing?.item_ids ?? items, p_reason: existing?.reason ?? reason,
     p_participant_scoped: existing?.participant_scoped ?? accessDecision === 'selected', p_shift: data.shift.id, p_disbursed: confirmed });
    if (error) throw error;
   } else await paymentFunction('actv-admin-payments', { action: 'participant-refund', provider: data.provider, orderId: data.id, requestId: id,
    itemIds: existing?.item_ids ?? items, reason: existing?.reason ?? reason, participantScoped: existing?.participant_scoped ?? accessDecision === 'selected',
    refundCommission: existing?.refund_application_fee ?? fee, confirmed: true });
   setMessage('Solicitud consultada. Revisa el estado en el historial.'); setItems([]); setConfirmed(false); setRequestId(null); onChanged?.();
  } catch { setMessage('No se confirmó la devolución. Recupera la misma solicitud; no crees otra. Para efectivo se requiere caja abierta con fondos.'); }
  finally { setRevision((r) => r + 1); setBusy(false); }
 }
 if (!data) return <p role="status">{message || 'Consultando participantes y reembolsos…'}</p>;
 const selectedItems = data.items.filter((item) => items.includes(item.id));
 const selectedAmount = selectedItems.reduce((total, item) => total + item.amount, 0);
 const recordedRequest = data.requests.find((row) => row.id === requestId);
 const endedRequest = recordedRequest && ['succeeded', 'failed', 'canceled'].includes(recordedRequest.status);
 const canSubmit = selectedItems.length > 0 && accessDecision !== '' && confirmed && reason.trim().length >= 3 &&
  data.financial.captured > 0 && (data.channel !== 'cash' || Boolean(data.shift));
 return <section aria-label="Reembolsos por participante" className={styles.refundForm}>
  <h3>Reembolsos por participante</h3>
  <p>Cobrado {money(data.financial.captured)} · Devuelto {money(data.financial.refunded)} · Pendiente {money(data.financial.pending)}</p>
  {data.financial.hold && <p>Pedido retenido para revisión. Las devoluciones sin correspondencia y los contracargos requieren conciliación.</p>}
  <p>El importe se calcula por participante. Se conservan los lugares y el historial de asistencia.</p>
  {data.requests.map((r) => <div className={styles.refundHistory} key={r.id}><strong>{money(r.amount)} · {refundStatus[r.status] ?? r.status}</strong><p>{r.reason}</p><code>{r.id}</code>
   <ul>{data.items.filter(item => r.item_ids.includes(item.id)).map(item => <li key={item.id}>{participantLabel(item)} · {item.name} · {money(item.amount)}</li>)}</ul>
   <p>{r.participant_scoped ? 'Decisión registrada: conservar acceso de participantes no devueltos.' : 'Revisión de acceso del pedido completo.'}</p>
   {!readOnly && data.channel !== 'cash' && ['requested', 'pending', 'requires_action'].includes(r.status) && <button data-actv-command="text" type="button" className={styles.iconButton}
    disabled={busy || (requestId !== null && requestId !== r.id)} onClick={() => void submit(r)}>Recuperar esta solicitud</button>}
   {!readOnly && data.provider === 'mercadopago' && ['requested', 'pending', 'requires_action'].includes(r.status) &&
    <MercadoPagoRefundRecovery orderId={data.id} request={{ requestId: r.id }} disabled={busy}
     onRecovered={() => { setRequestId(null); setItems([]); setConfirmed(false); setRevision(value => value + 1); onChanged?.(); }} />}
  </div>)}
  {readOnly ? <p>Actualiza el detalle del pago para volver a habilitar las acciones.</p> : <form onSubmit={(event) => { event.preventDefault(); if (canSubmit) void submit(); }}>
   {data.channel === 'cash' && !data.shift && <p>Para registrar una devolución en efectivo, primero abre una caja con fondos.</p>}
   <fieldset disabled={busy || Boolean(requestId)}>
    <legend>Participantes cuyo importe se devolverá</legend>
    {data.items.map((i) => <label key={i.id} className={styles.check}><input type="checkbox" checked={items.includes(i.id)}
     disabled={i.reserved || i.refunded >= i.amount} onChange={(e) => { setItems(e.target.checked ? [...items, i.id] : items.filter((id) => id !== i.id)); setConfirmed(false); }} />
     {participantLabel(i)} · {i.name} · {money(i.amount)} · {i.refunded >= i.amount ? 'Devuelto' : i.reserved ? 'En otra solicitud' : i.eligible ? 'Acceso vigente' : 'Acceso retenido'}</label>)}
   </fieldset>
   <p role="status"><strong>{selectedItems.length} {selectedItems.length === 1 ? 'participante' : 'participantes'} · {money(selectedAmount)} a devolver</strong></p>
   <fieldset disabled={busy || Boolean(requestId)}>
    <legend>Acceso de los demás participantes</legend>
    <label className={styles.check}><input type="radio" name="refund-access" value="selected" checked={accessDecision === 'selected'}
     onChange={() => { setAccessDecision('selected'); setConfirmed(false); }} />Conservar el acceso de los demás participantes.</label>
    <label className={styles.check}><input type="radio" name="refund-access" value="review-order" checked={accessDecision === 'review-order'}
     onChange={() => { setAccessDecision('review-order'); setConfirmed(false); }} />Enviar el acceso del pedido completo a revisión.</label>
   </fieldset>
   <label>Motivo del reembolso (queda en el historial)<textarea required minLength={3} maxLength={500} value={reason} disabled={busy || Boolean(requestId)} onChange={(e) => setReason(e.target.value)} /></label>
   {data.channel !== 'cash' && data.provider !== 'mercadopago' && <label className={styles.check}><input type="checkbox" checked={fee} disabled={busy || Boolean(requestId)} onChange={(e) => setFee(e.target.checked)} />Solicitar a Stripe la reversión proporcional de la comisión al organizador.</label>}
   <p>{data.channel === 'cash' ? 'El gerente entrega el importe desde su caja abierta y registra la salida real para el corte.' :
    'El proveedor devuelve el importe al medio de pago original. La devolución queda acreditada cuando el proveedor la confirma.'}</p>
   <label className={styles.check}><input type="checkbox" checked={confirmed} disabled={busy} onChange={(e) => setConfirmed(e.target.checked)} />{data.channel === 'cash' ? `Confirmo que entregué ${money(selectedAmount)} en efectivo.` : `Confirmo la devolución de ${money(selectedAmount)} a la tarjeta original para los participantes seleccionados.`}</label>
   {endedRequest ? <button data-actv-command="text" className={styles.iconButton} type="button" onClick={() => {
    setRequestId(null); setItems([]); setConfirmed(false); setMessage('Consulta el estado de la solicitud anterior en el historial.');
   }}>Cerrar esta solicitud</button> : <button data-actv-command={requestId ? 'secondary' : 'confirm-danger'} className={styles.danger} type="submit" disabled={busy || !canSubmit || Boolean(recordedRequest)}>{busy ? 'Consultando…' : requestId ? 'Recuperar la misma solicitud' : data.channel === 'cash' ? 'Registrar entrega de efectivo' : 'Confirmar reembolso de participantes'}</button>}
  </form>}
  {message && <p role="status">{message}</p>}
 </section>;
}
