'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, Check, Clock3, PackageCheck, ReceiptText, RefreshCw, Search, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { raceDate } from '@/app/_pagos/race-date';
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

const rosterFilters = [
  ['all', 'Todos'], ['present', 'Presentes'], ['unrecorded', 'Sin asistencia'],
  ['pending', 'Kit pendiente'], ['delivered', 'Kit entregado'],
] as const;
const resultNumber = new Intl.NumberFormat('es-MX');
const recordSections = [
  ['data', 'Datos'], ['attendance', 'Asistencia'],
  ['link', 'Vinculación'], ['refund', 'Reembolso'],
] as const;
type RecordSection = (typeof recordSections)[number][0];

export default function EventOperationsRoster({ eventId, eventDate, onReviewKit }: {
  eventId: string;
  eventDate?: string;
  onReviewKit?: (folio: string, delivered: boolean) => void;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<Roster | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [registration, setRegistration] = useState<Roster['rows'][number] | null>(null);
  const [recordSection, setRecordSection] = useState<RecordSection>('data');
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const selectedHeading = useRef<HTMLHeadingElement>(null);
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
    setSelectedId(null);
    setOffset(0);
    setNotice('');
  }

  function changeFilter(value: string) {
    setLoading(true);
    setFilter(value);
    setSelectedId(null);
    setOffset(0);
    setNotice('');
  }

  const countText = data && !loading ? `${resultNumber.format(data.total)} ${data.total === 1 ? 'inscripción' : 'inscripciones'}` : '';

  const selected = data?.rows.find(row => row.id === selectedId);
  const canCheckIn = selected && data?.can_record && selected.entry_allowed && !selected.attended;
  const nameOf = (row: Roster['rows'][number]) => [row.atletas?.nombre, row.atletas?.apellido].filter(Boolean).join(' ') || 'Nombre no registrado';
  function selectRow(row: Roster['rows'][number]) {
    setSelectedId(row.id);
    requestAnimationFrame(() => selectedHeading.current?.focus({
      preventScroll: !window.matchMedia('(max-width: 740px)').matches,
    }));
  }

  function backToRoster() {
    setSelectedId(null);
    requestAnimationFrame(() => search.current?.focus());
  }

  function openRecord(row: Roster['rows'][number]) {
    setRecordSection('data');
    setRegistration(row);
  }

  function showRecordSection(section: RecordSection) {
    setRecordSection(section);
    dialog.current?.scrollTo({ top: 0 });
  }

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
      if (window.matchMedia('(max-width: 740px)').matches) backToRoster();
      else { search.current?.focus(); search.current?.select(); }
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
    <section className={`${styles.roster} ${styles.rosterDesk}`} aria-label="Inscripciones y asistencia" data-roster-detail={Boolean(selected)}>
      {error && <p role="alert" className={styles.error + ' ' + styles.deskFeedback}>{error}</p>}
      <p role="status" className={notice ? styles.success + ' ' + styles.deskFeedback : styles.visuallyHidden}>{notice}</p>
      <div className={styles.deskIndex}>
      <div className={styles.rosterTop}>
        <h2 className={styles.heading}><label htmlFor="actv-roster-search">Folio o participante</label></h2>
        <button data-actv-command="text" className={styles.rosterAction} onClick={reload} disabled={loading || busy}>
          <RefreshCw size={16} aria-hidden="true" /> {error && !data ? 'Reintentar' : 'Actualizar'}
        </button>
      </div>
      <div className={styles.rosterSearch} data-query={Boolean(query)}>
        <Search className={styles.searchIcon} size={22} aria-hidden="true" />
        <input ref={search} id="actv-roster-search" className="actv-control" type="search" value={query} maxLength={120} placeholder="Ej. ACTV-042 o Ana Torres"
          onChange={event => updateQuery(event.target.value)} />
        {query && <button data-actv-command="icon" type="button" className={styles.clearRosterSearch} aria-label="Limpiar búsqueda"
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
      {data && <>
        {data.rows.length > 0 && <div className={styles.deskResults} aria-busy={loading}>
          <table role="table" aria-label="Inscripciones encontradas">
            <tbody>{data.rows.map(row => <tr key={row.id}>
              <td><button data-actv-select="row" type="button" aria-pressed={selectedId === row.id} onClick={() => selectRow(row)} disabled={loading || busy}>
                <strong>{nameOf(row)}</strong><Check aria-hidden="true" data-actv-check />
                <span>{row.folio_asignado} · {row.attended ? 'Presente' : row.entry_allowed ? 'Acceso vigente' : 'Acceso no vigente'}</span>
              </button></td>
            </tr>)}</tbody>
          </table>
        </div>}
        {!loading && data.rows.length === 0 && <div className={styles.rosterEmpty}>
          <p className={styles.muted}>{query.trim() || filter !== 'all' ? 'Sin resultados. Prueba con otro folio, nombre o filtro.' : 'Todavía no hay inscripciones para esta carrera.'}</p>
          {filter !== 'all' && <button data-actv-command="text" type="button" className={styles.rosterAction} onClick={() => { changeFilter('all'); search.current?.focus(); }}>Quitar filtro</button>}
        </div>}
        {data.total > 30 && <div className={styles.pager}>
          <button data-actv-command="text" className={styles.button} disabled={offset === 0 || loading} onClick={() => { setSelectedId(null); setOffset(Math.max(0, offset - 30)); }}>Anterior</button>
          <span>{offset + 1}–{Math.min(offset + 30, data.total)} de {data.total}</span>
          <button data-actv-command="text" className={styles.button} disabled={offset + 30 >= data.total || loading} onClick={() => { setSelectedId(null); setOffset(offset + 30); }}>Siguiente</button>
        </div>}
        <details className={styles.disclosure}>
          <summary data-actv-disclosure>Totales de la carrera</summary>
          <dl className={styles.stats}>{Object.entries({
            Inscripciones: data.stats.registrations, 'Accesos vigentes': data.stats.eligible,
            'Pago histórico sin validar': data.stats.legacy_unknown, 'No vigentes': data.stats.ineligible,
            Kits: data.stats.kits, Presentes: data.stats.attended,
          }).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        </details>
      </>}
      </div>
      <section className={styles.deskTask} aria-label="Inscripción seleccionada">
        {selected && <button type="button" data-actv-nav-item="back" className={styles.deskBack} onClick={backToRoster}><ArrowLeft size={17} aria-hidden="true" /> Inscripciones</button>}
        {selected ? <div key={selected.id} data-actv-pane>
          <p className={styles.deskFolio}>{selected.folio_asignado}</p>
          <h2 ref={selectedHeading} tabIndex={-1}>{nameOf(selected)}</h2>
          <dl className={styles.deskFacts}>
            <div><dt>Acceso</dt><dd>{selected.entry_allowed ? 'Vigente' : 'No vigente'}</dd></div>
            <div><dt>Asistencia</dt><dd>{selected.attended ? 'Presente' : 'Sin registrar'}</dd></div>
            <div><dt>Kit</dt><dd>{selected.kit_entregado ? 'Entregado' : 'Pendiente'}</dd></div>
            {selected.paquete_comprado && <div><dt>Paquete</dt><dd>{selected.paquete_comprado}{selected.atletas?.talla_playera ? ' · ' + selected.atletas.talla_playera : ''}</dd></div>}
            {selected.actv_eligible === null && <div><dt>Pago</dt><dd>Histórico sin validar</dd></div>}
          </dl>
          <div className={styles.deskActions}>
            {canCheckIn && <button data-actv-command="primary" className={styles.checkInAction} onClick={() => void attendance(selected)} disabled={busy || loading}><Check size={17} aria-hidden="true" /> Registrar asistencia</button>}
            <button data-actv-command="secondary" className={styles.rosterAction} onClick={() => openRecord(selected)} disabled={loading}>Detalle <ArrowUpRight size={15} aria-hidden="true" /></button>
            {data?.can_sell && <button data-actv-command="text" className={styles.rosterAction} onClick={() => void openReceipt(selected.id)} disabled={busy || loading}><ReceiptText size={15} aria-hidden="true" /> Recibo</button>}
            {data?.can_sell && selected.folio_asignado && onReviewKit && <button data-actv-command="text" type="button" className={styles.rosterAction}
              disabled={busy || loading} onClick={() => onReviewKit(selected.folio_asignado, selected.kit_entregado === true)}>
              <PackageCheck size={17} aria-hidden="true" /> Revisar kit
            </button>}
          </div>
        </div> : <div className={styles.deskEmpty}><h2>Busca una inscripción</h2><p>Selecciona un nombre o folio para verificar la asistencia, el acceso y el kit.</p></div>}
      </section>
      {registration && <dialog ref={dialog} className={styles.recordDialog} aria-labelledby="registration-detail-title" onClose={() => setRegistration(null)}>
        <header className={styles.recordChrome}>
          <div className={styles.recordHeader}>
            <div><h2 id="registration-detail-title">Folio {registration.folio_asignado}</h2><p>{nameOf(registration)}</p></div>
            <button data-actv-command="icon" aria-label="Cerrar detalle" type="button" onClick={() => dialog.current?.close()}><X size={20} aria-hidden="true" /></button>
          </div>
          <nav className={styles.recordNav} aria-label="Secciones del folio">
            {(data?.can_sell ? recordSections : recordSections.slice(0, 2)).map(([key, label]) => (
              <button key={key} type="button" data-actv-nav-item="tabs"
                aria-current={recordSection === key ? 'true' : undefined}
                aria-controls={'record-' + key} onClick={() => showRecordSection(key)}>
                {label}
              </button>
            ))}
          </nav>
        </header>
        <div id="record-data" className={styles.recordPane} data-actv-pane hidden={recordSection !== 'data'}>
          <RegistrationRecord registrationId={registration.id} onChanged={reload}/>
        </div>
        <div id="record-attendance" className={styles.recordPane} data-actv-pane hidden={recordSection !== 'attendance'}>
          <AttendanceRecord registrationId={registration.id} onChanged={reload}/>
        </div>
        {data?.can_sell && <>
          <div id="record-link" className={styles.recordPane} data-actv-pane hidden={recordSection !== 'link'}>
            <ParticipantLinking registrationId={registration.id}/>
          </div>
          <div id="record-refund" className={styles.recordPane} data-actv-pane hidden={recordSection !== 'refund'}>
            <ParticipantRefunds registrationId={registration.id} onChanged={reload}/>
          </div>
        </>}
      </dialog>}
      {receipt && <SaleReceipt receipt={receipt} onClose={() => setReceipt(null)}/>}
    </section>
  );
}
