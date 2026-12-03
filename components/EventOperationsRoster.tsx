'use client';

import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import RegistrationRecord from './RegistrationRecord';
import ParticipantLinking from './ParticipantLinking';
import ParticipantRefunds from './ParticipantRefunds';
import AttendanceRecord from './AttendanceRecord';
import SaleReceipt from './SaleReceipt';
import { loadSaleReceipt, type SaleReceipt as Receipt } from '@/lib/sale-receipt';
import type { Registration } from '@/lib/legacy-types';
import styles from './EventOperations.module.css';

type Roster = {
  rows: (Registration & { attended: boolean; provenance: string })[];
  total: number;
  can_sell: boolean;
  can_record: boolean;
  stats: { registrations: number; eligible: number; legacy_unknown: number; ineligible: number; kits: number; attended: number };
};

export default function EventOperationsRoster({ eventId, eventDate }: { eventId: string; eventDate?: string }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<Roster | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [registration, setRegistration] = useState<Roster['rows'][number] | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const startAttendance = useRef(false);
  const todayParts = new Intl.DateTimeFormat('en', { timeZone: 'America/Matamoros', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts();
  const today = ['year', 'month', 'day'].map(part => todayParts.find(item => item.type === part)?.value).join('-');
  const futureEvent = Boolean(data && !data.can_record && eventDate && eventDate > today);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      void supabase.rpc('actv_operations_roster', {
        p_event_id: eventId, p_query: query, p_filter: filter, p_offset: offset, p_limit: 30,
      }).abortSignal(controller.signal).then(({ data, error }) => {
        if (controller.signal.aborted) return;
        setData(error ? null : data as Roster);
        setError(error?.message ?? '');
        setLoading(false);
      });
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [eventId, query, filter, offset, revision]);

  useEffect(() => {
    if (registration && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [registration]);

  function reload() { setRevision(value => value + 1); }

  async function attendance(row: Roster['rows'][number]) {
    if (startAttendance.current) return;
    startAttendance.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { error } = await supabase.rpc('actv_record_attendance', { p_event_id: eventId, p_registration_id: row.id });
      if (error) throw error;
      setData(current => current ? {
        ...current,
        rows: current.rows.map(item => item.id === row.id ? { ...item, attended: true } : item),
      } : current);
      setNotice('Asistencia confirmada · Folio ' + row.folio_asignado);
      search.current?.focus();
      search.current?.select();
      reload();
    } catch (failure) {
      const message = (failure as { message?: string }).message;
      setError(message ? message + '. Consulta el folio antes de volver a intentarlo.' : 'No se pudo confirmar la asistencia. Consulta el folio antes de repetir la operación.');
    } finally {
      startAttendance.current = false;
      setBusy(false);
    }
  }

  async function openReceipt(id: string) {
    setBusy(true);
    setError('');
    try { setReceipt(await loadSaleReceipt({ p_registration_id: id })); }
    catch (failure) { setError((failure as { message?: string }).message ?? 'Recibo no disponible.'); }
    finally { setBusy(false); }
  }

  return (
    <section className={styles.panel}>
      <div className={styles.row}>
        <h2 className={styles.heading}>Inscripciones y asistencia</h2>
        <button className={styles.button} onClick={reload} disabled={loading || busy}>Actualizar</button>
      </div>
      <div className={styles.lookup}>
        <label className={styles.field}>Folio o participante
          <input ref={search} type="search" value={query} maxLength={120} placeholder="Ej. ACTV-042 o Ana Torres"
            onChange={event => { setLoading(true); setQuery(event.target.value); setOffset(0); setNotice(''); }} />
        </label>
        <label className={styles.field}>Filtrar
          <select value={filter} onChange={event => { setLoading(true); setFilter(event.target.value); setOffset(0); }}>
            <option value="all">Todos</option><option value="pending">Kit pendiente</option>
            <option value="delivered">Kit entregado</option><option value="present">Con asistencia</option>
            <option value="unrecorded">Sin asistencia</option>
          </select>
        </label>
      </div>
      <p className={styles.muted}>Verifica el acceso y registra la asistencia en la fila del participante.</p>
      {futureEvent && <p className={styles.notice}>El registro de asistencia abre el día de la carrera.</p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <p role="status" className={notice ? styles.success : styles.visuallyHidden}>{notice}</p>
      {loading && <p role="status" className={styles.notice}>Consultando inscripciones…</p>}
      {data && <>
        {data.rows.length > 0 && <div className={styles.tableWrap} aria-busy={loading}>
          <table className={styles.table}>
            <thead><tr><th>Folio y participante</th><th>Estado</th><th>Operación</th></tr></thead>
            <tbody>{data.rows.map(row => {
              const canCheckIn = data.can_record && row.entry_allowed && !row.attended;
              return <tr key={row.id}>
                <td><strong>{row.folio_asignado}</strong><span className={styles.participantName}>
                  {[row.atletas?.nombre, row.atletas?.apellido].filter(Boolean).join(' ') || 'Nombre no registrado'}
                </span><small>{row.paquete_comprado} · Talla {row.atletas?.talla_playera ?? 'No registrada'}</small></td>
                <td><div className={styles.rowStates}>
                  <span className={row.entry_allowed ? styles.goodBadge : styles.warningBadge}>{row.entry_allowed ? 'Acceso vigente' : 'Acceso no vigente'}</span>
                  <span className={row.attended ? styles.goodBadge : styles.neutralBadge}>{row.attended ? 'Presente' : 'Sin asistencia'}</span>
                  <span className={styles.neutralBadge}>{row.kit_entregado ? 'Kit entregado' : 'Kit pendiente'}</span>
                </div>{row.actv_eligible === null && <small>Pago histórico sin validar</small>}</td>
                <td><div className={styles.actions}>
                  {canCheckIn && <button className={styles.button + ' ' + styles.primary}
                    onClick={() => void attendance(row)} disabled={busy || loading}>Registrar asistencia</button>}
                  <button className={styles.button} onClick={() => setRegistration(row)} disabled={loading}>Detalle</button>
                  {data.can_sell && <button className={styles.button} onClick={() => void openReceipt(row.id)} disabled={busy || loading}>Recibo</button>}
                </div></td>
              </tr>;
            })}</tbody>
          </table>
        </div>}
        {!loading && data.rows.length === 0 && <p className={styles.muted}>
          {query || filter !== 'all' ? 'Sin resultados. Prueba con otro folio, nombre o filtro.' : 'Todavía no hay inscripciones para esta carrera.'}
        </p>}
        {data.total > 30 && <div className={styles.pager}>
          <button className={styles.button} disabled={offset === 0 || loading} onClick={() => setOffset(Math.max(0, offset - 30))}>Anterior</button>
          <span>{offset + 1}–{Math.min(offset + 30, data.total)} de {data.total}</span>
          <button className={styles.button} disabled={offset + 30 >= data.total || loading} onClick={() => setOffset(offset + 30)}>Siguiente</button>
        </div>}
        <details className={styles.disclosure}>
          <summary>Totales de la carrera</summary>
          <dl className={styles.stats}>{Object.entries({
            Inscripciones: data.stats.registrations, 'Accesos vigentes': data.stats.eligible,
            'Pago histórico sin validar': data.stats.legacy_unknown, 'No vigentes': data.stats.ineligible,
            Kits: data.stats.kits, Presentes: data.stats.attended,
          }).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        </details>
      </>}
      {registration && <dialog ref={dialog} className={styles.recordDialog} aria-labelledby="registration-detail-title" onClose={() => setRegistration(null)}>
        <div className={styles.row}>
          <h2 id="registration-detail-title">Folio {registration.folio_asignado}</h2>
          <button className={styles.button} onClick={() => dialog.current?.close()}>Cerrar detalle</button>
        </div>
        <RegistrationRecord registrationId={registration.id} onChanged={reload}/>
        <AttendanceRecord registrationId={registration.id} onChanged={reload}/>
        {data?.can_sell && <>
          <ParticipantLinking registrationId={registration.id}/>
          <ParticipantRefunds registrationId={registration.id} onChanged={reload}/>
        </>}
      </dialog>}
      {receipt && <SaleReceipt receipt={receipt} onClose={() => setReceipt(null)}/>}
    </section>
  );
}
