'use client';

import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ChevronDown, ClipboardCheck, Wallet, RefreshCw } from 'lucide-react';
import { supabase } from '@/shared/supabase/client';
import OperationsDialog from '../../shared/ui/OperationsDialog';
import styles from './CashCustodyDesk.module.css';

const money = (amount: number) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(amount / 100);
const cents = (value: string) => /^\d+(?:[.,]\d{1,2})?$/.test(value.trim()) ? Math.round(Number(value.trim().replace(',', '.')) * 100) : NaN;
type Order = { order_id: string; race: string; amount: number; expires_at: string; custody: string | null; tendered: number | null; retained_amount: number | null; custody_revision: string | null; custody_recorded_at: string | null; live_mode: boolean; operator: string; operator_name?: string | null };
type Shift = { id: string; operator: string; operator_name?: string | null; opening: number; expected: number; live_mode: boolean | null; opened_at?: string };
type Refund = { request_id: string; order_id: string; race: string; shift_id: string; amount: number; prepared_at: string };
type Action = { kind: 'order'; row: Order } | { kind: 'shift'; row: Shift } | { kind: 'refund'; row: Refund };
const environment = (live: boolean | null | undefined) => live == null ? 'Entorno por determinar' : live ? 'Real' : 'Prueba';
const dateTime = new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Matamoros', dateStyle: 'medium', timeStyle: 'short' });
const when = (value: string | null | undefined) => value && Number.isFinite(Date.parse(value)) ? dateTime.format(new Date(value)) : '—';
const receiptState = (row: Order) => row.custody === 'retained' ? 'Efectivo retenido sin resolver' : row.custody === 'prepared' ? 'Recepción preparada' : 'Orden sin captura registrada';

function Queue({ title, count, empty, children }: { title: string; count: number; empty: string; children: ReactNode }) {
  return <section className={styles.queue} aria-label={title}>
    <h3>{title}<span>{count}</span></h3>
    {count ? <ul>{children}</ul> : <p className={styles.empty}>{empty}</p>}
  </section>;
}

/** Manager-operated physical custody exceptions. A resolution must describe
 * what actually happened to money; none of these actions invent a sale. */
export default function CashCustodyDesk({ onResolved }: { onResolved: () => void }) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [refunds, setRefunds] = useState<Refund[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [lastRead, setLastRead] = useState<string>();
  const [action, setAction] = useState<Action | null>(null);
  const [resolution, setResolution] = useState('');
  const [reason, setReason] = useState('');
  const [amount, setAmount] = useState('');
  const [confirmed, setConfirmed] = useState(false);

  async function refresh() {
    const [desk, pending] = await Promise.all([supabase.rpc('actv_cash_incident_desk'), supabase.rpc('actv_prepared_cash_refunds')]);
    if (desk.error || pending.error || !Array.isArray(desk.data?.orders) || !Array.isArray(desk.data?.shifts) || !Array.isArray(pending.data)) throw Error('No se pudo actualizar la consulta de efectivo.');
    setOrders(desk.data.orders); setShifts(desk.data.shifts); setRefunds(pending.data); setLoaded(true);
    setStale(false); setLastRead(new Date().toISOString());
  }
  async function consult() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError(''); setStale(true);
    try { await refresh(); }
    catch { setError('No se pudo consultar el registro. Actualiza antes de resolver una incidencia.'); }
    finally { busyRef.current = false; setBusy(false); }
  }
  function begin(next: Action) {
    if (busyRef.current || stale) return;
    setAction(next); setReason(''); setConfirmed(false); setResolution(''); setFormError('');
    const pending = next.kind === 'order' ? next.row.retained_amount ?? next.row.tendered : null;
    setAmount(pending == null ? '' : (pending / 100).toFixed(2));
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyRef.current || stale || !action || !confirmed || reason.trim().length < 3) return;
    const value = resolution === 'not_received' ? 0 : cents(amount);
    if (action.kind === 'order' && action.row.custody === 'retained' &&
        (resolution === 'not_received' || (resolution === 'returned' && value !== action.row.retained_amount))) {
      setFormError('Confirma la devolución del importe pendiente exacto.'); return;
    }
    if ((action.kind !== 'shift' && !resolution) || (action.kind !== 'refund' && (!Number.isSafeInteger(value) || value < 0))) {
      setFormError('Indica el resultado confirmado y el importe físico en pesos.'); return;
    }
    busyRef.current = true;
    setBusy(true); setNotice(''); setError(''); setFormError(''); setStale(true);
    try {
      let result;
      if (action.kind === 'order') {
        result = await supabase.rpc('actv_resolve_cash_tender_checked', { p_order_id: action.row.order_id, p_resolution: resolution, p_amount: value, p_reason: reason, p_expected_revision: action.row.custody_revision });
      } else if (action.kind === 'shift') {
        result = await supabase.rpc('actv_emergency_close_cash_shift', { p_shift_id: action.row.id, p_counted: value, p_reason: reason });
      } else {
        result = await supabase.rpc('actv_resolve_prepared_cash_refund', { p_request: action.row.request_id, p_disbursed: resolution === 'disbursed', p_reason: reason });
      }
      if (result.error) throw result.error;
      setNotice('Resolución física registrada con su referencia original.');
      setAction(null);
      try { onResolved(); await refresh(); }
      catch { setStale(true); setError('La resolución se registró. Falta actualizar la consulta. No repitas la operación física.'); }
    } catch (failure) {
      setAction(null);
      setError(`No se pudo confirmar el registro. Consulta el estado original antes de repetir una acción física. ${(failure as {message?: string})?.message ?? ''}`);
    } finally { busyRef.current = false; setBusy(false); }
  }

  return <details data-console-disclosure>
    <summary data-actv-disclosure><Wallet size={19} aria-hidden="true"/><span data-console-disclosure-copy><strong>Incidencias de efectivo y cierre de emergencia</strong><span>{!loaded ? 'Recepciones, devoluciones y turnos' : stale ? 'Consulta por actualizar' : `${orders.length + refunds.length} incidencias · ${shifts.length} turnos abiertos`}</span></span><ChevronDown size={17} data-actv-chevron aria-hidden="true"/></summary>
    <div data-console-disclosure-body className={styles.desk}>
      <div className={styles.toolbar}><p>Verifica el efectivo recibido, devuelto o retenido antes de registrar una resolución.</p><button data-actv-command="secondary" type="button" disabled={busy} onClick={() => void consult()}><RefreshCw size={16} aria-hidden="true"/>{busy ? 'Consultando…' : loaded ? 'Actualizar incidencias y turnos' : 'Consultar incidencias y turnos'}</button></div>
      {notice && <p role="status" className={styles.notice}>{notice}</p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {loaded && <>
        <p className={styles.readAt}>{stale ? 'Datos anteriores, acciones bloqueadas' : 'Última consulta'} · {when(lastRead)}</p>
        <Queue title="Recepciones pendientes" count={orders.length} empty="No hay recepciones pendientes.">
          {orders.map(row => <li key={row.order_id}><div><strong>{row.race}</strong><p className={styles.pending}>{receiptState(row)}</p><p>{environment(row.live_mode)} · Operador: {row.operator_name || row.operator}</p><p className={styles.reference}>Orden <code>{row.order_id}</code></p></div><div className={styles.rowAction}><strong>{row.retained_amount != null ? <><small>Pendiente por devolver </small>{money(row.retained_amount)}</> : money(row.amount)}</strong><button data-actv-command="secondary" type="button" disabled={busy || stale} onClick={() => begin({ kind: 'order', row })}>Revisar recepción</button></div></li>)}
        </Queue>
        <Queue title="Devoluciones preparadas" count={refunds.length} empty="No hay devoluciones pendientes.">
          {refunds.map(row => <li key={row.request_id}><div><strong>{row.race}</strong><p>{environment(shifts.find(shift => shift.id === row.shift_id)?.live_mode)} · {when(row.prepared_at)}</p><p className={styles.reference}>Solicitud <code>{row.request_id}</code></p></div><div className={styles.rowAction}><strong>{money(row.amount)}</strong><button data-actv-command="secondary" type="button" disabled={busy || stale} onClick={() => begin({ kind: 'refund', row })}>Revisar devolución</button></div></li>)}
        </Queue>
        <Queue title="Turnos abiertos" count={shifts.length} empty="No hay turnos abiertos.">
          {shifts.map(row => <li key={row.id}><div><strong>{row.operator_name || row.operator}</strong><p>{environment(row.live_mode)} · Apertura {when(row.opened_at)}</p><p className={styles.reference}>Turno <code>{row.id}</code></p></div><div className={styles.rowAction}><strong><small>Esperado </small>{money(row.expected)}</strong><button data-actv-command="secondary" type="button" disabled={busy || stale} onClick={() => begin({ kind: 'shift', row })}>Cierre por administración</button></div></li>)}
        </Queue>
      </>}
      {action && <OperationsDialog label={action.kind === 'order' ? 'Resolver recepción' : action.kind === 'refund' ? 'Resolver devolución' : 'Cierre auditado del turno'} icon={ClipboardCheck} busy={busy} error={formError} onDismiss={() => setAction(null)}>
        <form aria-label="Resolución de custodia de efectivo" onSubmit={save} className={styles.form}>
        <div className={styles.context}><div><strong>{action.kind === 'shift' ? action.row.operator_name || action.row.operator : action.row.race}</strong><p>{environment(action.kind === 'refund' ? shifts.find(shift => shift.id === action.row.shift_id)?.live_mode : action.row.live_mode)}</p></div><strong>{money(action.kind === 'shift' ? action.row.expected : action.row.amount)}</strong></div>
        <dl className={styles.facts}>{action.kind === 'order' && <><div><dt>Efectivo presentado o preparado</dt><dd>{action.row.tendered == null ? 'Sin registro' : money(action.row.tendered)}</dd></div><div><dt>Estado</dt><dd>{receiptState(action.row)}</dd></div>{action.row.retained_amount != null && <div><dt>Pendiente por devolver</dt><dd>{money(action.row.retained_amount)}</dd></div>}<div><dt>Último registro de custodia</dt><dd>{when(action.row.custody_recorded_at)}</dd></div></>}{action.kind === 'shift' && <div><dt>Fondo inicial</dt><dd>{money(action.row.opening)}</dd></div>}<div><dt>Referencia original</dt><dd><code>{action.kind === 'order' ? action.row.order_id : action.kind === 'shift' ? action.row.id : action.row.request_id}</code></dd></div>{action.kind === 'refund' && <><div><dt>Orden</dt><dd><code>{action.row.order_id}</code></dd></div><div><dt>Turno</dt><dd><code>{action.row.shift_id}</code></dd></div></>}</dl>
        <p className={styles.guidance}>Registra únicamente lo que ya verificaste físicamente. Conserva la referencia para cualquier aclaración.</p>
        {action.kind !== 'shift' && <label className="block">Resultado confirmado físicamente<select className="actv-control mt-1 block" required value={resolution} disabled={busy} onChange={event => { setResolution(event.target.value); setConfirmed(false); }}><option value="">Selecciona el resultado</option>{action.kind === 'order' ? <><option value="not_received" disabled={action.row.custody === 'retained'}>No se recibió efectivo</option><option value="returned">Todo el efectivo pendiente fue devuelto</option><option value="retained">Efectivo aún retenido (pendiente)</option></> : <><option value="disbursed">El efectivo sí se entregó</option><option value="not_disbursed">No se entregó efectivo (cancelar solicitud)</option></>}</select></label>}
        {action.kind === 'shift' || (action.kind === 'order' && resolution !== '' && resolution !== 'not_received') ? <label className="block">{action.kind === 'shift' ? 'Efectivo contado (MXN)' : 'Importe físico devuelto o retenido (MXN)'}<input className="actv-control mt-1 block" value={amount} inputMode="decimal" required disabled={busy} onChange={event => { setAmount(event.target.value); setConfirmed(false); }} /></label> : null}
        <label className="block">Motivo y evidencia física<textarea className="actv-control mt-1 block" value={reason} required minLength={3} maxLength={500} disabled={busy} onChange={event => { setReason(event.target.value); setConfirmed(false); }} /></label>
        <label className="actv-choice"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />Confirmo que verifiqué el resultado físico y que no se repetirá una entrega o cobro.</label>
        <div data-console-dialog-actions><button data-actv-command="secondary" type="button" disabled={busy} onClick={() => setAction(null)}>Cancelar</button><button data-actv-command="primary" type="submit" disabled={busy || stale || !confirmed}>{busy ? 'Registrando…' : 'Registrar resolución'}</button></div>
      </form></OperationsDialog>}
    </div>
  </details>;
}
