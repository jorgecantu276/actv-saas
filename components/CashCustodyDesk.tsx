'use client';

import { useState, type FormEvent } from 'react';
import { supabase } from '@/lib/supabase';

const money = (amount: number) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(amount / 100);
const cents = (value: string) => /^\d+(?:[.,]\d{1,2})?$/.test(value.trim()) ? Math.round(Number(value.trim().replace(',', '.')) * 100) : NaN;
type Order = { order_id: string; race: string; amount: number; expires_at: string; custody: string | null; tendered: number | null; live_mode: boolean; operator: string; operator_name?: string | null };
type Shift = { id: string; operator: string; operator_name?: string | null; opening: number; expected: number; live_mode: boolean | null };
type Refund = { request_id: string; order_id: string; race: string; shift_id: string; amount: number };
type Action = { kind: 'order'; row: Order } | { kind: 'shift'; row: Shift } | { kind: 'refund'; row: Refund };

/** Manager-operated physical custody exceptions. A resolution must describe
 * what actually happened to money; none of these actions invent a sale. */
export default function CashCustodyDesk({ onResolved }: { onResolved: () => void }) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [refunds, setRefunds] = useState<Refund[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [action, setAction] = useState<Action | null>(null);
  const [resolution, setResolution] = useState('');
  const [reason, setReason] = useState('');
  const [amount, setAmount] = useState('');
  const [confirmed, setConfirmed] = useState(false);

  async function refresh() {
    const [desk, pending] = await Promise.all([supabase.rpc('actv_cash_incident_desk'), supabase.rpc('actv_prepared_cash_refunds')]);
    if (desk.error || pending.error) throw desk.error ?? pending.error;
    setOrders(desk.data.orders); setShifts(desk.data.shifts); setRefunds(pending.data); setLoaded(true);
  }
  async function perform(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setMessage('');
    try { await work(); } catch (failure) { setMessage((failure as { message?: string })?.message ?? 'No se pudo completar. Consulta el registro antes de repetir una acción física.'); }
    finally { setBusy(false); }
  }
  function begin(next: Action) {
    setAction(next); setReason(''); setConfirmed(false); setResolution('');
    setAmount(next.kind === 'order' && next.row.tendered != null ? (next.row.tendered / 100).toFixed(2) : '');
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || !confirmed || reason.trim().length < 3) return;
    await perform(async () => {
      let result;
      if (action.kind === 'order') {
        const value = resolution === 'not_received' ? 0 : cents(amount);
        if (!resolution || !Number.isSafeInteger(value) || value < 0) throw Error('Indica el importe físico en pesos.');
        result = await supabase.rpc('actv_resolve_cash_tender', { p_order_id: action.row.order_id, p_resolution: resolution, p_amount: value, p_reason: reason });
      } else if (action.kind === 'shift') {
        const value = cents(amount);
        if (!Number.isSafeInteger(value) || value < 0) throw Error('Indica el efectivo contado en pesos.');
        result = await supabase.rpc('actv_emergency_close_cash_shift', { p_shift_id: action.row.id, p_counted: value, p_reason: reason });
      } else {
        if (!resolution) throw Error('Indica si se entregó el efectivo.');
        result = await supabase.rpc('actv_resolve_prepared_cash_refund', { p_request: action.row.request_id, p_disbursed: resolution === 'disbursed', p_reason: reason });
      }
      if (result.error) throw result.error;
      setAction(null); setMessage('Resolución física registrada con su referencia original.');
      await refresh(); onResolved();
    });
  }

  return <details data-console-disclosure>
    <summary data-actv-disclosure><strong>Incidencias de efectivo y cierre de emergencia</strong></summary>
    <div data-console-disclosure-body className="space-y-4">
      <p className="text-sm">Consulta el efectivo físicamente recibido o devuelto antes de resolver. Una orden sin captura conserva su referencia y no emite folios.</p>
      <button data-actv-command="secondary" type="button" disabled={busy} onClick={() => void perform(refresh)}>{loaded ? 'Actualizar incidencias y turnos' : 'Consultar incidencias y turnos'}</button>
      {loaded && <>
        <h3 className="font-semibold">Recepciones pendientes ({orders.length})</h3>
        {orders.map(row => <div key={row.order_id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2 text-sm"><div><strong>{row.race} · {money(row.amount)} · {row.live_mode ? 'Real' : 'Prueba'}</strong><p>{row.custody === 'retained' ? 'Efectivo retenido sin resolver' : row.custody === 'prepared' ? 'Recepción preparada' : 'Orden sin captura registrada' }</p><p>Operador: {row.operator_name || row.operator}</p><code className="break-all">{row.order_id}</code></div><button data-actv-command="secondary" type="button" disabled={busy} onClick={() => begin({ kind: 'order', row })}>Revisar recepción</button></div>)}
        <h3 className="font-semibold">Devoluciones preparadas ({refunds.length})</h3>
        {refunds.map(row => <div key={row.request_id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2 text-sm"><div><strong>{row.race} · {money(row.amount)}</strong><p><code className="break-all">{row.request_id}</code></p></div><button data-actv-command="secondary" type="button" disabled={busy} onClick={() => begin({ kind: 'refund', row })}>Revisar devolución</button></div>)}
        <h3 className="font-semibold">Turnos abiertos ({shifts.length})</h3>
        {shifts.map(row => <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2 text-sm"><div><strong>Esperado {money(row.expected)} · {row.live_mode === null ? 'Entorno por determinar' : row.live_mode ? 'Real' : 'Prueba'}</strong><p>Turno <code className="break-all">{row.id}</code></p><p>Operador {row.operator_name || row.operator}</p></div><button data-actv-command="secondary" type="button" disabled={busy} onClick={() => begin({ kind: 'shift', row })}>Cierre por administración</button></div>)}
      </>}
      {action && <form aria-label="Resolución de custodia de efectivo" onSubmit={save} className="space-y-3 border-t pt-3 text-sm">
        <h4 className="font-semibold">{action.kind === 'order' ? `Recepción de ${action.row.race}` : action.kind === 'refund' ? `Devolución de ${money(action.row.amount)}` : 'Cierre auditado del turno'}</h4>
        {action.kind !== 'shift' && <label className="block">Resultado confirmado físicamente<select className="actv-control mt-1 block" required value={resolution} disabled={busy} onChange={event => { setResolution(event.target.value); setConfirmed(false); }}><option value="">Selecciona el resultado</option>{action.kind === 'order' ? <><option value="not_received">No se recibió efectivo</option><option value="returned">Todo el efectivo pendiente fue devuelto</option><option value="retained">Efectivo aún retenido (pendiente)</option></> : <><option value="disbursed">El efectivo sí se entregó</option><option value="not_disbursed">No se entregó efectivo (cancelar solicitud)</option></>}</select></label>}
        {action.kind === 'shift' || (action.kind === 'order' && resolution !== '' && resolution !== 'not_received') ? <label className="block">{action.kind === 'shift' ? 'Efectivo contado (MXN)' : 'Importe físico devuelto o retenido (MXN)'}<input className="actv-control mt-1 block" value={amount} inputMode="decimal" required disabled={busy} onChange={event => { setAmount(event.target.value); setConfirmed(false); }} /></label> : null}
        <label className="block">Motivo y evidencia física<textarea className="actv-control mt-1 block" value={reason} required minLength={3} maxLength={500} disabled={busy} onChange={event => { setReason(event.target.value); setConfirmed(false); }} /></label>
        <label className="actv-choice"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />Confirmo que verifiqué el resultado físico y que no se repetirá una entrega o cobro.</label>
        <div className="flex flex-wrap gap-2"><button data-actv-command="primary" type="submit" disabled={busy || !confirmed}>Registrar resolución</button><button data-actv-command="secondary" type="button" disabled={busy} onClick={() => setAction(null)}>Cancelar</button></div>
      </form>}
      {message && <p role="status">{message}</p>}
    </div>
  </details>;
}
