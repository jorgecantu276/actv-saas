'use client';

import { useRef, useState } from 'react';
import { supabase } from '../../shared/supabase/client';
import type { Registration } from '../event-operations/staff-types';
import { loadSaleReceipt, type SaleReceipt } from './sale-receipt';
import styles from './SaleStation.module.css';

type Match = Pick<Registration, 'id' | 'folio_asignado' | 'atletas' | 'paquete_comprado'>;
type Matches = { rows: Match[]; total: number };
const pageSize = 10;
const orderReference = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

export default function SaleLookup({ eventId, blocked, busy, onRecover, onReprint }: {
  eventId: string;
  blocked: boolean;
  busy: boolean;
  onRecover: (id: string) => void;
  onReprint: (receipt: SaleReceipt) => void;
}) {
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<Matches | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const heading = useRef<HTMLParagraphElement>(null);
  const search = query.trim();
  const byOrder = orderReference.test(search);
  const disabled = busy || loading;

  async function lookup(start: number) {
    if (byOrder) {
      if (!blocked) onRecover(search);
      return;
    }
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const { data, error } = await supabase.rpc('actv_operations_roster', {
        p_event_id: eventId, p_query: search, p_filter: 'all', p_offset: start, p_limit: pageSize,
      });
      const matches = data as unknown as Matches & { can_sell: boolean };
      if (error || !matches?.can_sell) throw new Error();
      setResult(matches);
      setOffset(start);
      requestAnimationFrame(() => heading.current?.focus());
    } catch {
      setError('No se pudieron consultar los folios. Vuelve a buscar antes de cobrar.');
    } finally {
      setLoading(false);
    }
  }

  async function reprint(id: string) {
    setLoading(true);
    setError('');
    try {
      const receipt = await loadSaleReceipt({ p_registration_id: id });
      if (receipt.event_id !== eventId) throw new Error('El recibo corresponde a otra carrera.');
      onReprint(receipt);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No se pudo consultar el recibo.');
    } finally {
      setLoading(false);
    }
  }

  return <>
    <form className={styles.toolForm} onSubmit={event => { event.preventDefault(); if (search && !disabled) void lookup(0); }}>
      <label className="text-sm font-semibold">Folio, orden, nombre o teléfono
        <input className="actv-control mt-1 block" type="search" placeholder="Ej. 001 o Ana Torres"
          value={query} maxLength={120} required autoComplete="off" readOnly={loading}
          onChange={event => { setQuery(event.target.value); setResult(null); setError(''); }} />
      </label>
      <button data-actv-command="primary" type="submit" disabled={disabled || !search || (byOrder && blocked)}
        aria-label={byOrder ? 'Recuperar por identificador' : 'Buscar'}>
        {loading ? 'Consultando…' : byOrder ? 'Recuperar' : 'Buscar'}
      </button>
    </form>
    {error && <p role="alert" className={styles.lookupError}>{error}</p>}
    {result && <>
      <p ref={heading} tabIndex={-1} role="status" className={styles.recentHeading}>
        {result.total ? `Folios · ${offset + 1}–${offset + result.rows.length} de ${result.total}` :
          'Sin folios en esta carrera. Si el pago quedó pendiente, revisa tus órdenes recientes.'}
      </p>
      {result.rows.length > 0 && <ul className={styles.recentList} aria-label="Ventas por folio">
        {result.rows.map(row => <li key={row.id} className={styles.lookupRow}>
          <div className={styles.recentIdentity}>
            <strong>{row.atletas?.nombre} {row.atletas?.apellido}</strong>
            <span>Folio {row.folio_asignado} · {row.paquete_comprado}</span>
          </div>
          <button type="button" data-actv-command="secondary" disabled={disabled} onClick={() => void reprint(row.id)}>
            Ver pago y reimprimir
          </button>
        </li>)}
      </ul>}
      {result.total > pageSize && <div className={styles.searchPager}>
        <button type="button" data-actv-command="text" disabled={disabled || !offset} onClick={() => void lookup(offset-pageSize)}>Anterior</button>
        <button type="button" data-actv-command="text" disabled={disabled || offset+pageSize >= result.total} onClick={() => void lookup(offset+pageSize)}>Siguiente</button>
      </div>}
    </>}
  </>;
}
