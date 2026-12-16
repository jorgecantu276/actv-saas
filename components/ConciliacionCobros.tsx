'use client';

import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import { centavos, formatMoney } from './CajaCobros';
import styles from './AdminPayments.module.css';

type Shift = {
  id: string;
  state: string;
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
  unmatched_charge_lines: number;
  bank_reference: string | null;
  bank_amount: number | null;
  bank_variance: number | null;
};
type Reconciliation = {
  shifts: Shift[];
  settlements: Settlement[];
};
type Target = { shift: Shift } | { payout: Settlement };

const states: Record<string, string> = {
  pending: 'Pendiente', issued: 'Emitido', closed: 'Cerrado', open: 'Abierto', review: 'Por revisar',
  voided: 'Anulado', paid: 'Pagado', failed: 'Fallido', canceled: 'Cancelado', in_transit: 'En tránsito',
};
const liveMode = (live: boolean) => live ? 'Producción' : 'Prueba';
const amount = (value: number | null | undefined, currency = 'mxn') =>
  value == null ? '—' : currency.toLowerCase() === 'mxn'
    ? formatMoney(value)
    : new Intl.NumberFormat('es-MX', { style: 'currency', currency }).format(value / 100);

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
                    {type === 'actions' ? cell : <span>{cell}</span>}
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
  const busy = useRef(false);
  const referenceField = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);

  const load = async () => {
    const { data, error } = await supabase.rpc('actv_reconciliation', { p_from: from, p_to: to });
    if (error) throw new Error('No se pudieron consultar los depósitos de este periodo.');
    setResult(data as Reconciliation);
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
    setTarget(record);
    const value = 'shift' in record ? record.shift.deposit_amount : record.payout.bank_amount;
    setBankAmount(value == null ? '' : (value / 100).toFixed(2));
    setReference(('shift' in record ? record.shift.deposit_reference : record.payout.bank_reference) ?? '');
    requestAnimationFrame(() => referenceField.current?.focus());
  };

  const recordMatch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run(async () => {
      const parsed = centavos(bankAmount);
      if (!target || parsed === null || !reference.trim()) throw new Error('Captura la referencia y el importe exacto del movimiento bancario.');
      const { error } = 'shift' in target
        ? await supabase.rpc('actv_match_cash_deposit', { p_shift_id: target.shift.id, p_reference: reference.trim(), p_amount: parsed })
        : await supabase.rpc('actv_match_bank', {
          p_account_id: target.payout.account_id,
          p_live_mode: target.payout.live_mode,
          p_payout_id: target.payout.payout_id,
          p_reference: reference.trim(),
          p_amount: parsed,
        });
      if (error) {
        if (error.code === '23505') throw new Error('Esa referencia bancaria ya está registrada.');
        throw new Error('No se pudo registrar el depósito. Consulta de nuevo para revisar su estado.');
      }
      setTarget(null);
      setNotice('Depósito registrado. Revisa la diferencia en el listado.');
      requestAnimationFrame(() => heading.current?.focus());
      await load();
    });
  };

  const matchButton = (record: Target) => (
    <button type="button" data-actv-command="secondary" aria-expanded={target !== null &&
      ('shift' in record ? 'shift' in target && target.shift === record.shift : 'payout' in target && target.payout === record.payout)}
      onClick={event => { trigger.current = event.currentTarget; editMatch(record); }} disabled={loading}>Registrar</button>
  );

  return (
    <section className={styles.reconciliationBody} aria-label="Conciliación de depósitos">
      <h2 className={styles.tableTitle} ref={heading} tabIndex={-1}>Conciliación de depósitos</h2>
      <div className={styles.reconciliationToolbar}>
        <p>Periodo consultado {from} a {to}</p>
        <button type="button" data-actv-command="secondary" disabled={loading} onClick={() => {
          setTarget(null);
          void run(load);
        }}>{loading ? 'Consultando…' : 'Consultar depósitos'}</button>
      </div>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {notice && <p role="status" className={styles.notice}>{notice}</p>}
      {target && (
        <form className={`${styles.reconciliationForm} actv-reveal`} onSubmit={recordMatch}>
          <p>
            {'shift' in target ? `Depósito de caja · ${target.shift.id}` : `Depósito Stripe · ${target.payout.payout_id}${target.payout.live_mode ? '' : ' · prueba'}`}
          </p>
          <label>
            Referencia bancaria
            <input ref={referenceField} className="actv-control" value={reference} maxLength={200} onChange={event => setReference(event.target.value)} required />
          </label>
          <label>
            Importe recibido ({'shift' in target ? 'MXN' : target.payout.currency.toUpperCase()})
            <input className="actv-control" value={bankAmount} inputMode="decimal" onChange={event => setBankAmount(event.target.value)} required />
          </label>
          <div className={styles.reconciliationToolbar}>
            <button type="submit" data-actv-command="primary" disabled={loading}>Registrar movimiento</button>
            <button type="button" data-actv-command="secondary" disabled={loading} onClick={() => {
              setTarget(null);
              requestAnimationFrame(() => trigger.current?.focus());
            }}>Cancelar</button>
          </div>
        </form>
      )}
      {result && (
        <>
          <Table title="Liquidaciones Stripe y depósitos" columns={['Liquidación', 'Modo', 'Estado', 'Importe', 'Detalle', 'Diferencia', 'Cargos sin orden', 'Referencia bancaria', 'Depositado', 'Diferencia bancaria', 'Registro']} rows={(result.settlements ?? []).filter(row => row.live_mode === live).map(row => ({ id: row.payout_id, cells: [
            row.payout_id, liveMode(row.live_mode), states[row.state] ?? row.state, amount(row.amount, row.currency),
            amount(row.lines_total, row.currency), amount(row.variance, row.currency), row.unmatched_charge_lines, row.bank_reference ?? '—', amount(row.bank_amount, row.currency),
            amount(row.bank_variance, row.currency), row.state === 'paid' && !row.bank_reference ? matchButton({ payout: row }) : '—',
          ] }))} />
          <Table title="Turnos y depósitos de caja" columns={['Turno', 'Estado', 'Esperado', 'Contado', 'Diferencia', 'Depósito esperado', 'Referencia bancaria', 'Depositado', 'Diferencia bancaria', 'Registro']} rows={(result.shifts ?? []).map(row => ({ id: row.id, cells: [
            row.id, states[row.state] ?? row.state, amount(row.expected), amount(row.counted), amount(row.variance), amount(row.deposit_expected),
            row.deposit_reference ?? '—', amount(row.deposit_amount), amount(row.deposit_variance),
            row.state === 'closed' && !row.deposit_reference ? matchButton({ shift: row }) : '—',
          ] }))} />
        </>
      )}
    </section>
  );
}
