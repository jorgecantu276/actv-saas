'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, Clock3, ReceiptText, RefreshCw, Search, X } from 'lucide-react';
import { supabase } from '@/shared/supabase/client';
import { raceDate } from '@/shared/ui/race-date';
import RegistrationRecord from '@/features/registration/RegistrationRecord';
import ParticipantLinking from '@/features/registration/ParticipantLinking';
import ParticipantRefunds from '@/features/payments/ParticipantRefunds';
import AttendanceRecord from './AttendanceRecord';
import SaleReceipt from '@/features/point-of-sale/SaleReceipt';
import { loadSaleReceipt, type SaleReceipt as Receipt } from '@/features/point-of-sale/sale-receipt';
import type { Registration } from './staff-types';
import styles from './EventOperations.module.css';

type Roster = {
  rows: (Registration & { attended: boolean; provenance: string })[];
  total: number;
  can_sell: boolean;
  can_record: boolean;
  stats: { registrations: number; eligible: number; legacy_unknown: number; ineligible: number; kits: number; attended: number };
};

const rosterFilters = [
  ['all', 'Todos'], ['present', 'Presentes'], ['unrecorded', 'Sin asistencia'],
  ['pending', 'Kit pendiente'], ['delivered', 'Kit entregado'],
] as const;
const resultNumber = new Intl.NumberFormat('es-MX');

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
        p_event_id: eventId, p_query: query.trim(), p_filter: filter, p_offset: offset, p_limit: 30,
      }).abortSignal(controller.signal).then(({ data, error }) => {
        if (controller.signal.aborted) return;
        setData(error ? null : data as Roster);
        setError(error ? 'No se pudieron consultar las inscripciones.' : '');
        setLoading(false);
      });
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [eventId, query, filter, offset, revision]);

  useEffect(() => {
    if (registration && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [registration]);

  function reload() { setLoading(true); setRevision(value => value + 1); }

  function updateQuery(value: string) {
    setLoading(true);
    setQuery(value);
    setOffset(0);
    setNotice('');
  }

  function changeFilter(value: string) {
    setLoading(true);
    setFilter(value);
    setOffset(0);
    setNotice('');
  }

  const countText = data && !loading ? `${resultNumber.format(data.total)} ${data.total === 1 ? 'inscripción' : 'inscripciones'}` : '';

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
    <section className={styles.roster} aria-label="Inscripciones y asistencia">
      <div className={styles.rosterTop}>
        <h2 className={styles.heading}><label htmlFor="actv-roster-search">Folio o participante</label></h2>
        <button className={styles.rosterAction} onClick={reload} disabled={loading || busy}>
          <RefreshCw size={16} aria-hidden="true" /> {error && !data ? 'Reintentar' : 'Actualizar'}
        </button>
      </div>
      <div className={styles.rosterSearch} data-query={Boolean(query)}>
        <Search className={styles.searchIcon} size={22} aria-hidden="true" />
        <input ref={search} id="actv-roster-search" className="actv-control" type="search" value={query} maxLength={120} placeholder="Ej. ACTV-042 o Ana Torres"
          onChange={event => updateQuery(event.target.value)} />
        {query && <button type="button" className={styles.clearRosterSearch} aria-label="Limpiar búsqueda"
          onClick={() => { updateQuery(''); search.current?.focus(); }}><X size={19} aria-hidden="true" /></button>}
      </div>
      {data && !data.can_record && <p className={styles.rosterSchedule}><Clock3 size={16} aria-hidden="true" />
        {futureEvent && eventDate ? `Asistencia a partir del ${raceDate(eventDate)}` : 'Asistencia no disponible'}</p>}
      <div className={styles.rosterResults}>
        <fieldset className={styles.rosterFilters}>
          <legend className={styles.visuallyHidden}>Filtrar inscripciones</legend>
          {rosterFilters.map(([value, label]) => <label className="actv-choice" key={value}>
            <input type="radio" name="roster-filter" value={value} checked={filter === value}
              onChange={() => changeFilter(value)} />
            <span>{label}</span>
          </label>)}
        </fieldset>
        <select className={`actv-control ${styles.rosterFilterSelect}`} aria-label="Filtrar inscripciones" value={filter}
          onChange={event => changeFilter(event.target.value)}>
          {rosterFilters.map(([value, label]) => <option value={value} key={value}>{value === 'all' ? 'Todos los estados' : label}</option>)}
        </select>
        <p className={styles.rosterCount} role="status">{loading ? 'Consultando…' : countText}</p>
      </div>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <p role="status" className={notice ? styles.success : styles.visuallyHidden}>{notice}</p>
      {data && <>
        {data.rows.length > 0 && <div className={`${styles.tableWrap} ${styles.rosterRows}`} aria-busy={loading}>
          <table className={`${styles.table} ${styles.rosterTable}`} role="table">
            <thead><tr><th>Participante</th><th>Estado</th><th>Acciones</th></tr></thead>
            <tbody role="rowgroup">{data.rows.map(row => {
              const canCheckIn = data.can_record && row.entry_allowed && !row.attended;
              const rowIdentity = `roster-${row.id}`;
              return <tr key={row.id} role="row">
                <td role="cell"><div id={rowIdentity}><strong className={styles.participantName}>
                  {[row.atletas?.nombre, row.atletas?.apellido].filter(Boolean).join(' ') || 'Nombre no registrado'}
                </strong><span className={styles.folio}>{row.folio_asignado}</span></div><small>{row.paquete_comprado}{row.atletas?.talla_playera && ` · Talla ${row.atletas.talla_playera}`}</small></td>
                <td role="cell"><div className={styles.rowStates}>
                  <span className={row.entry_allowed ? styles.goodBadge : styles.warningBadge}>{row.entry_allowed ? 'Acceso vigente' : 'Acceso no vigente'}</span>
                  <span className={row.attended ? styles.goodBadge : styles.neutralBadge}>{row.attended ? 'Presente' : 'Sin registrar'}</span>
                  <span className={styles.neutralBadge}>{row.kit_entregado ? 'Kit entregado' : 'Kit pendiente'}</span>
                </div>{row.actv_eligible === null && <small>Pago histórico sin validar</small>}</td>
                <td role="cell"><div className={styles.actions}>
                  {canCheckIn && <button className={styles.checkInAction} aria-describedby={rowIdentity}
                    onClick={() => void attendance(row)} disabled={busy || loading}><Check size={17} aria-hidden="true" /> Registrar asistencia</button>}
                  <button className={styles.rosterAction} aria-describedby={rowIdentity} onClick={() => setRegistration(row)} disabled={loading}>Detalle <ArrowUpRight size={15} aria-hidden="true" /></button>
                  {data.can_sell && <button className={styles.rosterAction} aria-describedby={rowIdentity} onClick={() => void openReceipt(row.id)} disabled={busy || loading}><ReceiptText size={15} aria-hidden="true" /> Recibo</button>}
                </div></td>
              </tr>;
            })}</tbody>
          </table>
        </div>}
        {!loading && data.rows.length === 0 && <div className={styles.rosterEmpty}>
          <p className={styles.muted}>{query.trim() || filter !== 'all' ? 'Sin resultados. Prueba con otro folio, nombre o filtro.' : 'Todavía no hay inscripciones para esta carrera.'}</p>
          {filter !== 'all' && <button type="button" className={styles.rosterAction} onClick={() => { changeFilter('all'); search.current?.focus(); }}>Quitar filtro</button>}
        </div>}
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
        <div className={styles.recordHeader}>
          <h2 id="registration-detail-title">Folio {registration.folio_asignado}</h2>
          <button className={styles.rosterAction} onClick={() => dialog.current?.close()}>Cerrar detalle <X size={18} aria-hidden="true" /></button>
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
