'use client';

import { Fragment, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { supabase } from '../../shared/supabase/client';
import { centavos, formatMoney } from '../point-of-sale/CajaCobros';
import styles from './AdminPayments.module.css';

type Shift = {
  id: string;
  state: string;
  opened_at: string;
  closed_at: string | null;
  expected: number;
  counted: number | null;
  variance: number | null;
  deposit_expected: number | null;
  deposit_amount: number | null;
  deposit_reference: string | null;
  deposit_variance: number | null;
};
type Settlement = {
  payout_id: string;
  account_id: string;
  live_mode: boolean;
  state: string;
  amount: number;
  currency: string;
  lines_total: number | null;
  variance: number | null;
  unmatched_charge_lines: number | null;
  detail_state?: 'complete' | 'manual' | 'incomplete' | 'unverified';
  detail_line_count?: number;
  bank_reference: string | null;
  bank_amount: number | null;
  bank_variance: number | null;
};
type Reconciliation = {
  shifts: Shift[];
  settlements: Settlement[];
};
type Target = { shift: Shift } | { payout: Settlement };
type MatchIntent = { target: Target; reference: string; amount: number };

const states: Record<string, string> = {
  pending: 'Pendiente', issued: 'Emitido', closed: 'Cerrado', open: 'Abierto', review: 'Por revisar',
  voided: 'Anulado', paid: 'Pagado', failed: 'Fallido', canceled: 'Cancelado', in_transit: 'En tránsito',
};
const detailStates = {
  complete: 'Detalle completo', manual: 'Liquidación manual · consultar estado de cuenta',
  incomplete: 'Detalle pendiente de completar', unverified: 'Detalle sin verificar',
};
const liveMode = (live: boolean) => live ? 'Producción' : 'Prueba';
const amount = (value: number | null | undefined, currency = 'mxn') =>
  value == null ? '—' : currency.toLowerCase() === 'mxn'
    ? formatMoney(value)
    : new Intl.NumberFormat('es-MX', { style: 'currency', currency }).format(value / 100);
const dateTime = new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Matamoros', dateStyle: 'medium', timeStyle: 'short' });
function Facts({ entries }: { entries: [string, ReactNode][] }) {
  return <dl className={styles.reconciliationFacts}>{entries.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

function Table({ title, columns, rows }: { title: string; columns: string[]; rows: { id: string; cells: ReactNode[] }[] }) {
  return (
    <section className={styles.register}>
      <h3 className={styles.tableTitle}>{title}</h3>
      <div data-actv-record-region className={styles.tableWrap}>
        <table data-actv-records role="table" className={styles.table} aria-label={title}>
          <thead role="rowgroup">
            <tr role="row">{columns.map(column => <th role="columnheader" scope="col" key={column}>{column}</th>)}</tr>
          </thead>
          <tbody role="rowgroup">
            {rows.map(row => (
              <tr key={row.id} role="row">
                {row.cells.map((cell, column) => {
                  const field = columns[column];
                  const type = column === 0 ? 'title' : field === 'Registro' ? 'actions' : undefined;
                  return <td key={field} role="cell" data-record-cell={type}>
                    {type !== 'actions' && <span data-record-label aria-hidden="true">{field}</span>}
                    {cell}
                  </td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className={styles.empty}>Sin registros en el periodo.</p>}
      </div>
    </section>
  );
}

export default function ConciliacionCobros({ from, to, live }: { from: string; to: string; live: boolean }) {
  const [result, setResult] = useState<Reconciliation | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [reference, setReference] = useState('');
  const [bankAmount, setBankAmount] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [stale, setStale] = useState(false);
  const [matching, setMatching] = useState<MatchIntent | null>(null);
  const intent = useRef<MatchIntent | null>(null);
  const busy = useRef(false);
  const referenceField = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);

  const load = async () => {
    const { data, error } = await supabase.rpc('actv_reconciliation', { p_from: from, p_to: to });
    if (error || !data) { setStale(true); throw new Error('No se pudieron consultar los depósitos de este periodo.'); }
    const refreshed = data as Reconciliation;
    setResult(refreshed);
    setStale(false);
    const pending = intent.current;
    if (pending) {
      const recorded = 'shift' in pending.target
        ? refreshed.shifts?.find(row => row.id === (pending.target as { shift: Shift }).shift.id)
        : refreshed.settlements?.find(row => row.payout_id === (pending.target as { payout: Settlement }).payout.payout_id &&
          row.account_id === (pending.target as { payout: Settlement }).payout.account_id && row.live_mode === (pending.target as { payout: Settlement }).payout.live_mode);
      const reference = recorded && ('deposit_reference' in recorded ? recorded.deposit_reference : recorded.bank_reference);
      const amount = recorded && ('deposit_amount' in recorded ? recorded.deposit_amount : recorded.bank_amount);
      if (reference && reference === pending.reference && amount === pending.amount) {
        intent.current = null; setMatching(null); setTarget(null);
        setNotice('El depósito ya estaba registrado con esa referencia e importe.');
      } else if (reference) {
        intent.current = null; setMatching(null); setTarget(null);
        setNotice('El depósito ya tiene una referencia o importe distinto. Revisa el listado antes de actuar.');
      }
    }
  };

  const run = async (work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    setError('');
    setNotice('');
    try {
      await work();
    } catch (failure) {
      setError((failure as { message?: string })?.message || 'No se pudo completar la conciliación.');
    } finally {
      busy.current = false;
      setLoading(false);
    }
  };

  const editMatch = (record: Target) => {
    if (busy.current || stale || intent.current) return;
    setTarget(record);
    const value = 'shift' in record ? record.shift.deposit_amount : record.payout.bank_amount;
    setBankAmount(value == null ? '' : (value / 100).toFixed(2));
    setReference(('shift' in record ? record.shift.deposit_reference : record.payout.bank_reference) ?? '');
    requestAnimationFrame(() => referenceField.current?.focus());
  };

  const recordMatch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run(async () => {
      if (stale) throw new Error('Consulta los depósitos actualizados antes de registrar.');
      const parsed = centavos(bankAmount);
      if (!target || parsed === null || !reference.trim()) throw new Error('Captura la referencia y el importe exacto del movimiento bancario.');
      const prepared = intent.current ?? { target, reference: reference.trim(), amount: parsed };
      intent.current = prepared;
      setMatching(prepared);
      setStale(true);
      const { error } = 'shift' in prepared.target
        ? await supabase.rpc('actv_match_cash_deposit', { p_shift_id: prepared.target.shift.id, p_reference: prepared.reference, p_amount: prepared.amount })
        : await supabase.rpc('actv_match_bank', {
          p_account_id: prepared.target.payout.account_id,
          p_live_mode: prepared.target.payout.live_mode,
          p_payout_id: prepared.target.payout.payout_id,
          p_reference: prepared.reference,
          p_amount: prepared.amount,
        });
      if (error) {
        if (error.code === '23505') {
          intent.current = null; setMatching(null);
          throw new Error('Esa referencia bancaria ya está registrada.');
        }
        setStale(true);
        throw new Error('No se confirmó el registro. Consulta los depósitos para verificar el movimiento antes de volver a registrar la misma referencia e importe.');
      }
      intent.current = null; setMatching(null); setTarget(null);
      setNotice('Depósito registrado. Revisa la diferencia en el listado.');
      requestAnimationFrame(() => heading.current?.focus());
      setStale(true);
      await load();
    });
  };

  const matchButton = (record: Target) => (
    <button type="button" data-actv-command="secondary" aria-expanded={target !== null &&
      ('shift' in record ? 'shift' in target && target.shift === record.shift : 'payout' in target && target.payout === record.payout)}
      onClick={event => { trigger.current = event.currentTarget; editMatch(record); }} disabled={loading || stale || matching !== null}>Registrar</button>
  );

  const expected = target ? 'shift' in target ? target.shift.deposit_expected : target.payout.amount : null;
  const targetCurrency = target && 'payout' in target ? target.payout.currency : 'mxn';
  const entered = centavos(bankAmount);
  return (
    <section className={styles.reconciliationBody} aria-label="Conciliación de depósitos">
      <h2 className={styles.tableTitle} ref={heading} tabIndex={-1}>Conciliación de depósitos</h2>
      <div className={styles.reconciliationToolbar}>
        <p>Periodo consultado {from} a {to}</p>
        <button type="button" data-actv-command="secondary" disabled={loading} onClick={() => {
          if (!intent.current) setTarget(null);
          void run(load);
        }}>{loading ? 'Consultando…' : 'Consultar depósitos'}</button>
      </div>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {notice && <p role="status" className={styles.notice}>{notice}</p>}
      {stale && result && <p role="status">El listado necesita actualizarse antes de registrar otro depósito.</p>}
      {target && (
        <form className={`${styles.reconciliationForm} actv-reveal`} method="post" onSubmit={recordMatch}>
          <p>
            {'shift' in target ? `Depósito de caja · ${target.shift.id}` : `Depósito Stripe · ${target.payout.payout_id}${target.payout.live_mode ? '' : ' · prueba'}`}
          </p>
          <Facts entries={[
            ['Depósito esperado', amount(expected, targetCurrency)],
            ['Diferencia con el importe recibido', amount(expected != null && entered != null ? entered - expected : null, targetCurrency)],
          ]} />
          <label>
            Referencia bancaria
            <input ref={referenceField} className="actv-control" value={reference} disabled={loading || Boolean(matching)} maxLength={200} onChange={event => setReference(event.target.value)} required />
          </label>
          <label>
            Importe recibido ({'shift' in target ? 'MXN' : target.payout.currency.toUpperCase()})
            <input className="actv-control" value={bankAmount} disabled={loading || Boolean(matching)} inputMode="decimal" onChange={event => setBankAmount(event.target.value)} required />
          </label>
          <div className={styles.reconciliationToolbar}>
            <button type="submit" data-actv-command="primary" disabled={loading || stale}>{matching ? 'Reintentar el mismo registro' : 'Registrar movimiento'}</button>
            <button type="button" data-actv-command="secondary" disabled={loading || Boolean(matching)} onClick={() => {
              setTarget(null);
              requestAnimationFrame(() => trigger.current?.focus());
            }}>Cancelar</button>
          </div>
        </form>
      )}
      {result && (
        <>
          <p className={styles.reference}>Los depósitos de Stripe corresponden al entorno seleccionado. Los turnos de caja se consultan por periodo.</p>
          <Table title="Liquidaciones Stripe y depósitos" columns={['Liquidación', 'Importes de Stripe', 'Depósito bancario', 'Registro']} rows={(result.settlements ?? []).filter(row => row.live_mode === live).map(row => ({ id: row.payout_id, cells: [
            <Fragment key="identity"><strong>{states[row.state] ?? row.state} · {liveMode(row.live_mode)}</strong><code className={styles.reference}>{row.payout_id}</code></Fragment>,
            <Facts key="accounting" entries={[
              ['Importe', amount(row.amount, row.currency)], ['Estado del detalle', detailStates[row.detail_state ?? 'unverified']],
              ['Movimientos importados', row.detail_line_count ?? '—'],
              ['Detalle', amount(row.detail_state === 'complete' ? row.lines_total : null, row.currency)],
              ['Diferencia', amount(row.detail_state === 'complete' ? row.variance : null, row.currency)],
              ['Cargos sin orden', row.detail_state === 'complete' ? row.unmatched_charge_lines : '—'],
            ]} />,
            <Facts key="bank" entries={[
              ['Referencia', row.bank_reference ?? '—'], ['Depositado', amount(row.bank_amount, row.currency)],
              ['Diferencia bancaria', amount(row.bank_variance, row.currency)],
            ]} />,
            row.state === 'paid' && !row.bank_reference ? matchButton({ payout: row }) : row.bank_reference ? 'Registrado' : '—',
          ] }))} />
          <Table title="Turnos y depósitos de caja" columns={['Turno', 'Corte de caja', 'Depósito bancario', 'Registro']} rows={(result.shifts ?? []).map(row => ({ id: row.id, cells: [
            <Fragment key="identity"><strong>{states[row.state] ?? row.state} · {dateTime.format(new Date(row.closed_at ?? row.opened_at))}</strong><code className={styles.reference}>{row.id}</code></Fragment>,
            <Facts key="accounting" entries={[
              ['Esperado', amount(row.expected)], ['Contado', amount(row.counted)], ['Diferencia', amount(row.variance)],
            ]} />,
            <Facts key="bank" entries={[
              ['Depósito esperado', amount(row.deposit_expected)], ['Referencia', row.deposit_reference ?? '—'],
              ['Depositado', amount(row.deposit_amount)], ['Diferencia bancaria', amount(row.deposit_variance)],
            ]} />,
            row.state === 'closed' && !row.deposit_reference ? matchButton({ shift: row }) : row.deposit_reference ? 'Registrado' : '—',
          ] }))} />
        </>
      )}
    </section>
  );
}
