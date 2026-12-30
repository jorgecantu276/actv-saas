'use client';

import { measureOperation } from '@/shared/performance';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, Check, ChevronRight, ClipboardCheck, Clock3, FileText, Link2, PackageCheck, ReceiptText, RefreshCw, Search, WalletCards, X } from 'lucide-react';
import { supabase } from '@/shared/supabase/client';
import { raceDate } from '@/shared/ui/race-date';
import RegistrationRecord from '../registration/RegistrationRecord';
import ParticipantLinking from '../registration/ParticipantLinking';
import ParticipantRefunds from '../payments/ParticipantRefunds';
import AttendanceRecord from './AttendanceRecord';
import SaleReceipt from '../point-of-sale/SaleReceipt';
import { loadSaleReceipt, type SaleReceipt as Receipt } from '@/features/point-of-sale/sale-receipt';
import { kitEvidenceStatus } from '@/features/kit-handover/kit-evidence';
import type { Registration } from '@/features/event-operations/staff-types';
import styles from './EventOperations.module.css';

type CounterReview = { registration_id: string; folio: string; email: string };

function CounterReviews({ eventId, onReview }: { eventId: string; onReview: (review: CounterReview) => void }) {
  const [reviews, setReviews] = useState<CounterReview[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    void supabase.rpc('actv_counter_reviews', { p_event_id: eventId }).abortSignal(request.signal).then(({ data, error }) => {
      if (request.signal.aborted) return;
      setFailed(Boolean(error) || !Array.isArray(data));
      setReviews(Array.isArray(data) ? data as CounterReview[] : null);
    });
    return () => request.abort();
  }, [eventId, version]);

  if (failed) return <button type="button" data-actv-command="text" onClick={() => setVersion(v => v + 1)}>Reintentar consulta de solicitudes de caja</button>;
  if (!reviews?.length) return null;
  return <details data-actv-task>
    <summary data-actv-disclosure>Solicitudes de caja · {reviews.length}</summary>
    {reviews.map(review => <button type="button" key={review.registration_id + ':' + review.email}
      data-actv-command="secondary" className={styles.rosterAction} onClick={() => onReview(review)}>
      Revisar folio {review.folio} · {review.email}
    </button>)}
  </details>;
}

type Roster = {
  rows: (Registration & { attended: boolean; provenance?: string; can_mark_attendance?: boolean })[];
  total: number;
  can_sell: boolean;
  can_record: boolean;
  stats: { registrations: number; eligible: number; legacy_unknown: number; ineligible: number; kits: number; attended: number } | null;
};

const rosterFilters = [
  ['all', 'Todos'], ['present', 'Presentes'], ['unrecorded', 'Sin asistencia'],
  ['pending', 'Kit pendiente'], ['delivered', 'Kit entregado'],
] as const;
const resultNumber = new Intl.NumberFormat('es-MX');
const recordSections = [
  ['data', 'Datos', FileText], ['attendance', 'Asistencia', ClipboardCheck],
  ['link', 'Vinculación', Link2], ['refund', 'Reembolso', WalletCards],
] as const;
type RecordSection = (typeof recordSections)[number][0];

export default function EventOperationsRoster({ eventId, eventDate, initialFolio, initialFilter, onReviewKit, manager }: {
  eventId: string;
  eventDate?: string;
  initialFolio?: string;
  initialFilter?: 'all' | 'present' | 'unrecorded' | 'delivered';
  onReviewKit?: (folio: string, delivered: boolean) => void;
  manager: boolean;
}) {
  const [query, setQuery] = useState(initialFolio ?? '');
  const [filter, setFilter] = useState<string>(initialFilter ?? 'all');
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<Roster | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [registration, setRegistration] = useState<Pick<Registration, 'id' | 'folio_asignado'> & Partial<Pick<Registration, 'atletas'>> | null>(null);
  const [review, setReview] = useState<CounterReview | null>(null);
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
    const started = performance.now();
    const timer = setTimeout(() => {
      setLoading(true);
      const request = query.trim().startsWith('ACTV1|')
        ? supabase.rpc('actv_operations_roster_scan', { p_event_id: eventId, p_query: query.trim(), p_filter: filter })
        : supabase.rpc('actv_operations_roster', {
          p_event_id: eventId, p_query: query.trim(), p_filter: filter, p_offset: offset, p_limit: 30,
        });
      void request.abortSignal(controller.signal).then(({ data, error }) => {
        if (controller.signal.aborted) return;
        measureOperation(query.trim().startsWith('ACTV1|') ? 'roster-scan' : 'roster-search', started, !error);
        const result = error ? null : data as Roster;
        setData(result);
        if (!error && query.trim().startsWith('ACTV1|') && result?.rows.length === 1) {
          setSelectedId(result.rows[0].id);
        } else if (initialFolio && query.trim() === initialFolio && !error) {
          const exact = result?.rows.filter(row => row.folio_asignado.toLowerCase() === initialFolio.toLowerCase());
          if (exact?.length === 1) setSelectedId(exact[0].id);
        }
        setError(error ? query.trim().startsWith('ACTV1|') && error.code==='22023' ? error.message : 'No se pudieron consultar las inscripciones.' : '');
        setLoading(false);
      });
    }, query.trim() && !query.trim().startsWith('ACTV1|') ? 120 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [eventId, query, filter, offset, revision, initialFolio]);

  useEffect(() => {
    if (registration && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [registration]);

  function reload() { setLoading(true); setRevision(value => value + 1); }

  function updateQuery(value: string) {
    setLoading(true);
    if (value.trim().startsWith('ACTV1|')) setFilter('all');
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
  const canCheckIn = selected && data?.can_record && (data.can_sell ? selected.entry_allowed : selected.can_mark_attendance) && !selected.attended;
  const nameOf = (row: Partial<Pick<Registration, 'atletas'>>) => [row.atletas?.nombre, row.atletas?.apellido].filter(Boolean).join(' ') || 'Nombre no registrado';
  function selectRow(row: Roster['rows'][number]) {
    setSelectedId(row.id);
    requestAnimationFrame(() => selectedHeading.current?.focus({
      preventScroll: !window.matchMedia('(max-width: 900px)').matches,
    }));
  }

  function backToRoster() {
    setSelectedId(null);
    requestAnimationFrame(() => search.current?.focus());
  }

  function openRecord(row: Roster['rows'][number]) {
    setReview(null);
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
      if (window.matchMedia('(max-width: 900px)').matches) backToRoster();
      else { search.current?.focus(); search.current?.select(); }
      reload();
    } catch (failure) {
      const message = (failure as { message?: string }).message;
      setError(data?.can_sell && message ? message + '. Consulta el folio antes de volver a intentarlo.' : 'No se pudo confirmar la asistencia. Consulta el folio antes de repetir la operación.');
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
      {data?.can_sell && <CounterReviews key={eventId + ':' + revision} eventId={eventId} onReview={request => {
        setReview(request);
        setRecordSection('link');
        setRegistration({ id: request.registration_id, folio_asignado: request.folio });
      }} />}
      <div className={styles.rosterSearch} data-query={Boolean(query)}>
        <Search className={styles.searchIcon} size={22} aria-hidden="true" />
        <input ref={search} id="actv-roster-search" className="actv-control" type="search" value={query} maxLength={120} placeholder={data?.can_sell ? "QR, folio, nombre o teléfono" : "QR, folio o nombre"}
          onChange={event => updateQuery(event.target.value)} />
        {query && <button data-actv-command="icon" type="button" className={styles.clearRosterSearch} aria-label="Limpiar búsqueda"
          onClick={() => { updateQuery(''); search.current?.focus(); }}><X size={19} aria-hidden="true" /></button>}
      </div>
      {query.trim() && !query.startsWith('ACTV1|') && <p className={styles.muted}>Verifica el nombre y la carrera al consultar un folio manual o antiguo.</p>}
      {data?.can_sell && data.total > 1 && /^[+0-9(). -]+$/.test(query) && query.replace(/\D/g, '').length >= 7 && <p className={styles.muted}>Este número coincide con varios folios. Verifica el nombre antes de seleccionar.</p>}
      {data && !data.can_record && <p className={styles.rosterSchedule}><Clock3 size={16} aria-hidden="true" />
        {futureEvent && eventDate ? `Asistencia a partir del ${raceDate(eventDate)}` : 'Asistencia no disponible'}</p>}
      <div className={styles.rosterResults}>
        <div className={styles.queue} role="group" aria-label="Filtrar inscripciones">
          {rosterFilters.filter(([key]) => data?.can_sell || !['pending','delivered'].includes(key)).map(([value,label]) =>
            <button type="button" key={value} disabled={busy} aria-pressed={filter === value}
              onClick={() => { if (filter !== value) changeFilter(value); }}>{label}</button>)}
        </div>
        <p className={styles.rosterCount} role="status">{loading ? 'Consultando…' : countText}</p>
      </div>
      {data && <>
        {data.rows.length > 0 && <ul className={styles.deskResults} aria-label="Inscripciones encontradas" aria-busy={loading}>
          {data.rows.map(row => {
            const isSelected = selectedId === row.id;
            return <li key={row.id}>
              <button data-actv-select="row" type="button" aria-pressed={isSelected} onClick={() => selectRow(row)} disabled={loading || busy}>
                <strong>{nameOf(row)}</strong>
                <span>{[row.folio_asignado,row.attended ? 'Presente' : data.can_sell ? row.entry_allowed ? 'Acceso vigente' : 'Acceso no vigente' : 'Sin registrar',row.atletas?.talla_playera ? 'Talla '+row.atletas.talla_playera : null].filter(Boolean).join(' · ')}</span>
                {isSelected
                  ? <Check size={17} aria-hidden="true" className={styles.deskRowArrow} />
                  : <ChevronRight size={17} aria-hidden="true" className={styles.deskRowArrow} />}
              </button>
            </li>;
          })}
        </ul>}
        {!loading && data.rows.length === 0 && <div className={styles.rosterEmpty}>
          <p className={styles.muted}>{query.trim() || filter !== 'all' ? (data.can_sell ? 'Sin resultados. Prueba con otro folio, nombre, teléfono o filtro.' : 'Sin resultados. Prueba con otro folio, nombre o filtro.') : 'Todavía no hay inscripciones para esta carrera.'}</p>
          {filter !== 'all' && <button data-actv-command="text" type="button" className={styles.rosterAction} onClick={() => { changeFilter('all'); search.current?.focus(); }}>Quitar filtro</button>}
        </div>}
        {data.total > 30 && <div className={styles.pager}>
          <button data-actv-command="text" className={styles.button} disabled={offset === 0 || loading} onClick={() => { setSelectedId(null); setOffset(Math.max(0, offset - 30)); }}>Anterior</button>
          <span>{offset + 1}–{Math.min(offset + 30, data.total)} de {data.total}</span>
          <button data-actv-command="text" className={styles.button} disabled={offset + 30 >= data.total || loading} onClick={() => { setSelectedId(null); setOffset(offset + 30); }}>Siguiente</button>
        </div>}
        {data.stats ? <details className={styles.disclosure}>
          <summary data-actv-disclosure><ClipboardCheck size={19} aria-hidden="true" /><span data-console-disclosure-copy><strong>Totales de la carrera</strong><span>{data.stats.registrations} {data.stats.registrations === 1 ? "inscripción" : "inscripciones"} · {data.can_sell && <>{data.stats.kits} {data.stats.kits === 1 ? "kit" : "kits"} · </>}{data.stats.attended} {data.stats.attended === 1 ? "presente" : "presentes"}</span></span></summary>
          <dl className={styles.stats}>{Object.entries({
            Inscripciones: data.stats.registrations,
            ...(data.can_sell ? { 'Accesos vigentes': data.stats.eligible, 'Pago histórico sin validar': data.stats.legacy_unknown, 'No vigentes': data.stats.ineligible, Kits: data.stats.kits } : {}),
            Presentes: data.stats.attended,
          }).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        </details> : <p className={styles.muted}>Borra el código para consultar los totales de la carrera.</p>}
      </>}
      </div>
      <section className={styles.deskTask} aria-label="Inscripción seleccionada">
        {selected && <button type="button" data-actv-nav-item="back" className={styles.deskBack} onClick={backToRoster}><ArrowLeft size={17} aria-hidden="true" /> Inscripciones</button>}
        {selected ? <div key={selected.id} data-actv-pane>
          <p className={styles.deskFolio}>Folio {selected.folio_asignado}</p>
          <h2 ref={selectedHeading} tabIndex={-1}>{nameOf(selected)}</h2>
          <dl className={styles.deskFacts}>
            {data?.can_sell && <div><dt>Acceso</dt><dd>{selected.entry_allowed ? 'Vigente' : 'No vigente'}</dd></div>}
            <div><dt>Asistencia</dt><dd>{selected.attended ? 'Presente' : 'Sin registrar'}</dd></div>
            {data?.can_sell && <div><dt>Kit</dt><dd>{selected.kit_entregado ? 'Entregado' : 'Pendiente'}</dd></div>}
            {data?.can_sell && selected.kit_entregado && <div><dt>Foto de entrega</dt><dd>{kitEvidenceStatus(selected).label}</dd></div>}
            {selected.paquete_comprado && <div><dt>Paquete</dt><dd>{selected.paquete_comprado}</dd></div>}
            {selected.atletas?.talla_playera && <div><dt>Talla de playera</dt><dd>{selected.atletas.talla_playera}</dd></div>}
            {data?.can_sell && selected.atletas?.telefono && <div><dt>Teléfono</dt><dd><a href={`tel:${selected.atletas.telefono.replace(/[^+\d]/g,'')}`}>{selected.atletas.telefono}</a></dd></div>}
            {data?.can_sell && selected.atletas?.telefono_emergencia && <div><dt>Teléfono de emergencia</dt><dd><a href={`tel:${selected.atletas.telefono_emergencia.replace(/[^+\d]/g,'')}`}>{selected.atletas.telefono_emergencia}</a></dd></div>}
            {data?.can_sell && selected.actv_eligible === null && <div><dt>Pago</dt><dd>Histórico sin validar</dd></div>}
          </dl>
          <div className={styles.deskActions}>
            {canCheckIn && <button data-actv-command="primary" className={styles.checkInAction} onClick={() => void attendance(selected)} disabled={busy || loading}><Check size={17} aria-hidden="true" /> Registrar asistencia</button>}
            {data?.can_sell && <button data-actv-command="secondary" className={styles.rosterAction} onClick={() => openRecord(selected)} disabled={loading}>Detalle <ArrowUpRight size={15} aria-hidden="true" /></button>}
            {data?.can_sell && <button data-actv-command="text" className={styles.rosterAction} onClick={() => void openReceipt(selected.id)} disabled={busy || loading}><ReceiptText size={15} aria-hidden="true" /> Recibo</button>}
            {data?.can_sell && selected.folio_asignado && onReviewKit && <button data-actv-command="text" type="button" className={styles.rosterAction}
              disabled={busy || loading} onClick={() => onReviewKit(selected.folio_asignado, selected.kit_entregado === true)}>
              <PackageCheck size={17} aria-hidden="true" /> {selected.kit_entregado ? "Ver entrega de kit" : "Ir a entrega de kit"}
            </button>}
          </div>
        </div> : <div className={styles.deskEmpty}><h2>Inscripción</h2><p>{data?.can_sell ? 'Elige un participante para continuar.' : 'Elige un participante para registrar asistencia.'}</p></div>}
      </section>
      {registration && data?.can_sell && <dialog data-console-dialog="record" data-console-record ref={dialog} className={styles.recordDialog} aria-labelledby="registration-detail-title" onClose={() => setRegistration(null)}>
        <header className={styles.recordChrome}>
          <div className={styles.recordHeader}>
            <div><h2 id="registration-detail-title">Folio {registration.folio_asignado}</h2><p>{review ? 'Verifica la identidad antes de invitar.' : nameOf(registration)}</p></div>
            <button data-actv-command="secondary" aria-label="Volver al folio" type="button" onClick={() => dialog.current?.close()}><ArrowLeft size={18} aria-hidden="true" /> Volver al folio</button>
          </div>
          <nav className={styles.recordNav} aria-label="Secciones del folio">
            {recordSections.filter(([key])=>key!=='refund' || manager).map(([key, label, Icon]) => (
              <button key={key} type="button" data-actv-nav-item="tabs"
                aria-current={recordSection === key ? 'true' : undefined}
                aria-controls={'record-' + key} onClick={() => showRecordSection(key)}>
                <Icon size={18} aria-hidden="true" />{label}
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
            <ParticipantLinking registrationId={registration.id} reviewEmail={review?.email} onInvited={reload}/>
          </div>
          {manager&&<div id="record-refund" className={styles.recordPane} data-actv-pane hidden={recordSection !== 'refund'}>
            <ParticipantRefunds registrationId={registration.id} onChanged={reload}/>
          </div>}
        </>}
      </dialog>}
      {receipt && <SaleReceipt receipt={receipt} onClose={() => setReceipt(null)}/>}
    </section>
  );
}
