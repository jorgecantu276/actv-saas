'use client';


import styles from './EventOperations.module.css';
import { useClientReady } from '../../shared/ui/use-client-ready';
import type { Registration, StaffScreenProps } from './staff-types';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import Link from '../../shared/ui/RouteLink';
import { paymentPath } from '@/features/payments/actv-payment-paths';
import { createPortal } from 'react-dom';
import { useOperationsHistory } from './use-operations-history';
import OperationsDialog from '../../shared/ui/OperationsDialog';
import { supabase } from '../../shared/supabase/client';
import { readExportSnapshot, spreadsheetCell } from './complete-export';
import SaleReceipt from '../point-of-sale/SaleReceipt';
import { loadSaleReceipt, type SaleReceipt as SaleReceiptData } from '../point-of-sale/sale-receipt';
import { Search, Download, ArrowUpDown, FileSpreadsheet, Printer, ChevronLeft, ChevronRight, ChevronDown, History, Calendar } from 'lucide-react';
import { describePago, puedeReimprimir } from '../payments/eligibilidadFolio';
import { ageOnCivilDate } from '../../lib/civil-age';

// ✅ FUNCIÓN: Capitaliza la primera letra de cada palabra
const capitalizarNombres = (texto: string | null | undefined) => {
  if (!texto) return '';
  return texto
    .toLowerCase()
    .split(' ')
    .map(palabra => palabra.charAt(0).toUpperCase() + palabra.slice(1))
    .join(' ');
};



const obtenerCategoria = (edad: number | null) => {
  if (edad === null) return 'Sin categoría';
  if (edad <= 19) return '19 y menores';
  if (edad <= 29) return '20 a 29';
  if (edad <= 39) return '30 a 39';
  if (edad <= 49) return '40 a 49';
  if (edad <= 59) return '50 a 59';
  if (edad <= 69) return '60 a 69';
  return '70 y más';
};

type RaceStats = {
  registrations: number;
  kit_pending_eligible?: number;
  kit_pending_review?: number;
  legacy_unknown: number;
  kits: number;
  attended: number;
};

export default function TabReportes({ eventos, userRole, onReviewFolio, onReviewKit, onRoster }: Pick<StaffScreenProps, 'eventos' | 'userRole' | 'userId'> & {
  onReviewFolio: (folio: string) => void;
  onReviewKit: (folio: string, delivered: boolean) => void;
  onRoster: (filter: 'all' | 'present' | 'unrecorded' | 'delivered') => void;
}) {
  const isMounted = useClientReady();

  const [inscripciones, setInscripciones] = useState<Registration[]>([]);
  const [serverTotal, setServerTotal] = useState(0);
  const [raceStats, setRaceStats] = useState<RaceStats | null>(null);
  const [loadError, setLoadError] = useState('');
  const [exporting, setExporting] = useState(false);
  const exportController = useRef<AbortController | null>(null);
  useEffect(() => () => exportController.current?.abort(), []);

  const [filtroEvento, setFiltroEvento] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const [orden, setOrden] = useState('fecha_desc');
  const [loadedQuery, setLoadedQuery] = useState('');
  const [revision, setRevision] = useState(0);

  const [paginaActual, setPaginaActual] = useState(1);
  const inscripcionesPorPagina = 25;
  const cambiarBusqueda = (value: string) => { setBusqueda(value); setPaginaActual(1); };
  const cambiarFiltroEvento = (value: string) => { setFiltroEvento(value); setPaginaActual(1); };
  const cambiarOrden = (value: string) => { setOrden(value); setPaginaActual(1); };

  // ESTADOS PARA EL HISTORIAL DEL ATLETA
  const { history: atletaHistorial, loading: cargandoHistorial, error: errorHistorial, open: abrirHistorial, close: cerrarHistorial } = useOperationsHistory();
  const [ordenHistorial, setOrdenHistorial] = useState('reciente');


  const [actionError, setActionError] = useState("");
  const [ticketReciente, setTicketReciente] = useState<SaleReceiptData | null>(null);

  const event = eventos.find((item) => item.id === filtroEvento) ?? eventos[0];
  const eventId = event?.id ?? '';
  const query = JSON.stringify([eventId, busqueda, orden, paginaActual, revision]);
  const cargando = query !== loadedQuery;
  const consultarDatosSeguros = useCallback(async (offset = 0, limit = 25, signal?: AbortSignal) => {
    if (!eventId) return { rows: [] as Registration[], total: 0, stats: null };
    const request = supabase.rpc('actv_operations_roster', {
      p_event_id: eventId, p_query: busqueda, p_offset: offset, p_limit: limit, p_sort: orden,
    });
    const { data, error } = await (signal ? request.abortSignal(signal) : request);
    if (error || !data?.can_sell) throw new Error(error?.message || 'No se autorizó la consulta del reporte.');
    return data as { rows: Registration[]; total: number; stats?: RaceStats | null };
  }, [eventId, busqueda, orden]);
  useEffect(() => {
    const controller = new AbortController();
    void consultarDatosSeguros((paginaActual - 1) * inscripcionesPorPagina, inscripcionesPorPagina, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      const lastPage = Math.max(1, Math.ceil(data.total / inscripcionesPorPagina));
      if (paginaActual > lastPage) { setPaginaActual(lastPage); return; }
      setInscripciones(data.rows); setServerTotal(data.total); setRaceStats(data.stats ?? null); setLoadError('');
      setLoadedQuery(query);
    }).catch(() => {
      if (controller.signal.aborted) return;
      setInscripciones([]); setServerTotal(0); setRaceStats(null);
      setLoadError('No fue posible consultar el reporte. Revisa tu conexión.'); setLoadedQuery(query);
    });
    return () => controller.abort();
  }, [consultarDatosSeguros, paginaActual, query]);
  const totalPaginas = Math.ceil(serverTotal / inscripcionesPorPagina);
  const indexUltimaInscripcion = paginaActual * inscripcionesPorPagina;
  const indexPrimeraInscripcion = indexUltimaInscripcion - inscripcionesPorPagina;
  // LOGICA PARA EL HISTORIAL DEL ATLETA
  const verHistorial = (id: string, atleta: Registration['atletas']) => {
    setOrdenHistorial('reciente');
    void abrirHistorial(id, atleta);
  };

  const historialProcesado = atletaHistorial ? [...atletaHistorial.inscripciones] : [];
  historialProcesado.sort((a, b) => {
    if (ordenHistorial === 'reciente') return new Date(b.eventos?.fecha || 0).getTime() - new Date(a.eventos?.fecha || 0).getTime();
    if (ordenHistorial === 'antiguo') return new Date(a.eventos?.fecha || 0).getTime() - new Date(b.eventos?.fecha || 0).getTime();
    if (ordenHistorial === 'az') return (a.eventos?.nombre_carrera || '').localeCompare(b.eventos?.nombre_carrera || '');
    if (ordenHistorial === 'za') return (b.eventos?.nombre_carrera || '').localeCompare(a.eventos?.nombre_carrera || '');
    return 0;
  });

  // =======================================================
  // EXPORTAR A CSV (Capitalizado y Nombres Separados)
  // =======================================================
  const exportReport = async (format: 'csv' | 'xls', startList = false) => {
    if (exportController.current) return;
    const controller = new AbortController();
    exportController.current = controller;
    setExporting(true);
    setActionError('');
    try {
      const requestedAt = new Date().toISOString();
      const data = await readExportSnapshot<Registration>({ p_kind: 'roster', p_event_id: eventId,
        p_query: startList ? '' : busqueda, p_sort: startList ? 'folio_asc' : orden }, controller.signal);
      const headers = startList ? ['Folio', 'Nombres', 'Apellidos', 'Paquete', 'Talla', 'Asistencia', 'Kit', 'Carrera', 'Fecha de consulta UTC'] : ['Folio', 'Fecha de Registro', 'Nombres', 'Apellidos', 'Fecha de Nacimiento', 'Edad al Evento', 'Categoría', 'Teléfono', 'Emergencia', 'Club/Equipo', 'Ciudad', 'Género', 'Talla', 'Paquete', 'Cajero', 'Importe registrado', 'Estado del pago', 'Acceso a la carrera', 'Kit', 'Asistencia', 'Carrera', 'Fecha de consulta UTC'];
      const rows = startList ? data.filter(i=>i.entry_allowed===true).map(i=>[i.folio_asignado, capitalizarNombres(i.atletas?.nombre), capitalizarNombres(i.atletas?.apellido), i.paquete_comprado??'', i.atletas?.talla_playera??'', i.attended ? 'Confirmada' : 'Sin confirmar', i.kit_entregado ? 'Entregado' : 'Sin entregar', i.eventos?.nombre_carrera??'', requestedAt]) : data.map(i => {
        const age = ageOnCivilDate(i.atletas?.fecha_nacimiento, i.eventos?.fecha);
        return [i.folio_asignado, new Date(i.created_at).toLocaleDateString('es-MX'), capitalizarNombres(i.atletas?.nombre), capitalizarNombres(i.atletas?.apellido),
          i.atletas?.fecha_nacimiento ?? 'N/A', age ?? 'N/A', obtenerCategoria(age), i.atletas?.telefono ?? '', i.atletas?.telefono_emergencia ?? '',
          i.atletas?.club ?? '', i.atletas?.ciudad ?? '', i.atletas?.genero ?? '', i.atletas?.talla_playera ?? '', i.paquete_comprado ?? '',
          i.perfiles?.nombre_completo ?? 'No registrado', i.monto_pagado ?? '', i.actv_eligible === null ? 'Histórico sin validar' : i.actv_eligible ? 'Vigente' : 'No vigente', i.entry_allowed === true ? 'Permitido' : 'No vigente', i.kit_entregado ? 'Entregado' : 'Sin entregar', i.attended === true ? 'Confirmada' : i.attended === false ? 'Sin confirmar' : 'Desconocida', i.eventos?.nombre_carrera ?? '', requestedAt];
      });
      const csv = [headers, ...rows].map(row => row.map(value => '"' + spreadsheetCell(value).replaceAll('"', '""') + '"').join(',')).join('\n');
      const html = (value: unknown) => spreadsheetCell(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
      const table = '<html><head><meta charset="utf-8" /></head><body><table><tr>' + headers.map(value => '<th>' + html(value) + '</th>').join('') + '</tr>' + rows.map(row => '<tr>' + row.map(value => '<td>' + html(value) + '</td>').join('') + '</tr>').join('') + '</table></body></html>';
      const blob = new Blob(['\uFEFF' + (format === 'csv' ? csv : table)], { type: format === 'csv' ? 'text/csv;charset=utf-8;' : 'application/vnd.ms-excel;charset=utf-8;' });
      const url = URL.createObjectURL(blob), link = document.createElement('a');
      const raceName = event?.nombre_carrera.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
      link.href = url; link.download = (startList ? 'Lista_de_salida_ACTV_' : 'Reporte_ACTV_') + (raceName || 'carrera') + '_' + Date.now() + '.' + format;
      document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
    } catch (error) { if (!controller.signal.aborted) setActionError(error instanceof Error ? error.message : 'No se pudo exportar.'); }
    finally { exportController.current = null; if (!controller.signal.aborted) setExporting(false); }
  };
  const exportarCSV = () => exportReport('csv');
  const exportarExcel = () => exportReport('xls');

  const reimprimirTicket = async (inscripcion: Registration) => {
    try {
      setTicketReciente(await loadSaleReceipt({ p_registration_id: inscripcion.id }));
    } catch (error) { setActionError(error instanceof Error ? error.message : 'Recibo no disponible.'); }
  };



  return (
    <section className="space-y-5" aria-label="Reporte de inscripciones">
      {actionError && !atletaHistorial && <p role="alert" className="actv-feedback" data-console-feedback="error">{actionError}</p>}



      {exporting && <p role="status">Preparando el reporte completo…</p>}
      {!cargando && !loadError && raceStats && <section aria-label="Totales de la carrera" className="border-b border-slate-200 pb-3">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold">Resumen de carrera</h3>
          <button type="button" data-actv-command="text" disabled={exporting} onClick={() => setRevision(value => value + 1)}>Actualizar</button>
        </div>
        {raceStats.kit_pending_eligible != null && raceStats.kit_pending_review != null && <button
          className={styles.pendingReview} type="button" disabled={exporting} onClick={() => onReviewKit('', false)}>
          <span>Kits pendientes</span>
          <span>{raceStats.kit_pending_eligible} autorizados · {raceStats.kit_pending_review} por revisar</span>
          <ChevronRight aria-hidden="true" size={18} />
        </button>}
        <div className={styles.raceCounters}>
          {([
            ['all', 'Inscripciones', raceStats.registrations],
            ['delivered', 'Kits entregados', raceStats.kits],
            ['present', 'Presentes', raceStats.attended],
            ['unrecorded', 'Sin registrar', Math.max(0, raceStats.registrations - raceStats.attended)],
          ] as const).map(([filter, label, count]) => <button key={filter} type="button" disabled={exporting} onClick={() => onRoster(filter)}>
            <span>{label} <ChevronRight size={16} aria-hidden="true" /></span>
            <strong>{count.toLocaleString('es-MX')}</strong>
          </button>)}
        </div>
        {raceStats.legacy_unknown > 0 && <p className="mt-3 text-sm text-amber-900">Históricas sin validar · {raceStats.legacy_unknown}</p>}
      </section>}
      <div className="no-print">
        <div className="flex flex-wrap justify-between items-start gap-3">
          <div>
            <h2 className="text-base font-semibold">Inscripciones</h2>
            {eventos.length !== 1 && <p className="mt-1 text-sm font-semibold">{event?.nombre_carrera ?? 'No hay una carrera disponible'}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {userRole === 'Administrador' && event && <Link href={paymentPath({ eventId: event.id }, true)} data-actv-command="secondary" className="text-sm">Ver pagos de esta carrera <span aria-hidden="true">↗</span></Link>}
            {(userRole === 'Administrador' || userRole === 'Moderador') && <details className={styles.exportOptions}>
              <summary><Download size={16} aria-hidden="true" /> Descargar</summary>
              <div>
              <p className="mt-1 text-sm text-slate-600">CSV y Excel respetan la búsqueda. La lista de salida incluye todos los accesos vigentes.</p>
              <button data-actv-command="secondary" disabled={exporting || cargando || !event || Boolean(loadError)} onClick={() => void exportReport('csv',true)}><Download size={16} aria-hidden="true" /> Lista de salida</button>
              <button data-actv-command="secondary" disabled={exporting || cargando || !serverTotal || Boolean(loadError)} onClick={() => void exportarCSV()}><Download size={16} aria-hidden="true" /> Exportar CSV</button>
              <button data-actv-command="secondary" disabled={exporting || cargando || !serverTotal || Boolean(loadError)} onClick={() => void exportarExcel()}><FileSpreadsheet size={16} aria-hidden="true" /> Exportar Excel</button>
              </div>
            </details>}
          </div>
        </div>

        {/* FILTROS */}
        <div className={`grid grid-cols-1 ${eventos.length > 1 ? "md:grid-cols-3" : "md:grid-cols-2"} gap-3 mt-4`}>
          <div className="relative group">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 group-focus-within:text-slate-900 transition-colors" />
            <input data-actv-field
              type="text"
              aria-label="Buscar en esta carrera por nombre o folio" disabled={exporting}
              placeholder="Nombre o folio"
              className="w-full bg-slate-50 border border-slate-200 p-3 pl-11 rounded-lg text-sm focus:border-[var(--actv-action)] text-slate-900 placeholder:text-slate-400 font-medium"
              value={busqueda}
              onChange={(e) => cambiarBusqueda(e.target.value)}
            />
          </div>

          {eventos.length > 1 && <div className="relative">
            <select data-actv-field
              className="w-full bg-slate-50 border border-slate-200 p-3 px-4 rounded-lg text-sm text-slate-900 font-bold appearance-none cursor-pointer focus:border-[var(--actv-action)]"
              aria-label="Carrera del reporte"
              value={eventId}
              disabled={exporting || eventos.length < 2}
              onChange={(e) => cambiarFiltroEvento(e.target.value)}
            >
              {!event && <option value="">Sin carrera disponible</option>}
              {eventos.map((ev) => <option key={ev.id} value={ev.id}>{ev.nombre_carrera}</option>)}
            </select>
            <ChevronDown className="absolute right-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
          </div>}

          <div className="relative">
            <ArrowUpDown className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
            <select data-actv-field
              className="w-full bg-slate-50 border border-slate-200 p-3 pl-11 rounded-lg text-sm text-slate-900 font-bold appearance-none cursor-pointer focus:border-[var(--actv-action)]"
              value={orden}
              aria-label="Ordenar inscripciones" disabled={exporting}
              onChange={(e) => cambiarOrden(e.target.value)}
            >
              <option value="fecha_desc">Más recientes</option>
              <option value="fecha_asc">Más antiguos</option>
              <option value="folio_asc">Por folio</option>
              <option value="nombre_asc">Por nombre</option>
            </select>
            <ChevronDown className="absolute right-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
          </div>
        </div>
      </div>

      {cargando ? (
        <div role="status" className="py-8 text-slate-600 text-sm">Consultando inscripciones…</div>
      ) : loadError ? (
        <div role="alert" className="actv-feedback" data-console-feedback="error">{loadError} <button data-actv-command="secondary" type="button" disabled={exporting} onClick={() => setRevision(value => value + 1)}>Volver a consultar</button></div>
      ) : (
        <>
          <div className="border-y border-slate-200 no-print">
            <div data-actv-record-region className="overflow-x-auto">
              <table data-actv-records role="table" aria-label="Resultados del reporte de inscripciones" className="w-full text-left text-sm ">
                <thead role="rowgroup">
                  <tr role="row" className="bg-slate-50/50 border-b border-slate-100">

                    <th role="columnheader" className="px-3 py-3 font-semibold text-slate-700 text-xs">Folio</th>
                    <th role="columnheader" className="px-3 py-3 font-semibold text-slate-700 text-xs">Corredor</th>

                    <th role="columnheader" className="px-3 py-3 font-semibold text-slate-700 text-xs">Club</th>
                    <th role="columnheader" className="px-3 py-3 font-semibold text-slate-700 text-xs">Contacto</th>
                    <th role="columnheader" className="px-3 py-3 font-semibold text-slate-700 text-xs">Talla</th>
                    <th role="columnheader" className="px-3 py-3 font-semibold text-slate-700 text-xs">Paquete / Pago</th>
                    <th role="columnheader" className="px-3 py-3 font-semibold text-slate-700 text-xs">Registro</th>
                    <th role="columnheader" className="px-3 py-3 font-semibold text-slate-700 text-xs text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody role="rowgroup" className="divide-y divide-slate-50">
                  {inscripciones.map((i) => {
                    const edadNumerica = ageOnCivilDate(i.atletas?.fecha_nacimiento, i.eventos?.fecha);
                    const categoriaTxt = obtenerCategoria(edadNumerica);

                    return (
                    <tr role="row" key={i.id} className="hover:bg-slate-50/80 transition-colors group">

                      <td role="cell" className="px-3 py-3 font-mono font-semibold text-slate-900 text-sm"><span data-record-label aria-hidden="true">Folio</span>{i.folio_asignado && <button
                        type="button" data-actv-command="text" className="font-bold underline" aria-label={'Abrir folio ' + i.folio_asignado}
                        disabled={exporting} onClick={() => onReviewFolio(i.folio_asignado)}>{i.folio_asignado}</button>}</td>
                      <td data-record-cell="title" role="cell" className="px-3 py-3">
                        <button data-actv-command="text"
                          onClick={event => { event.currentTarget.focus({ preventScroll: true }); verHistorial(i.atleta_id, i.atletas); }}
                        >
                          {capitalizarNombres(i.atletas?.nombre)} {capitalizarNombres(i.atletas?.apellido)}
                        </button>
                        <p className="text-xs text-slate-600 mt-1">{[edadNumerica !== null ? `${edadNumerica} años` : null, categoriaTxt, i.atletas?.genero].filter(Boolean).join(' · ')}</p>
                      </td>

                      <td role="cell" className="px-3 py-3 text-slate-700 font-bold"><span data-record-label aria-hidden="true">Club</span>{i.atletas?.club || 'Libre'}</td>
                      <td role="cell" className="px-3 py-3 text-slate-600 font-medium"><span data-record-label aria-hidden="true">Contacto</span>
                        {i.atletas?.telefono || i.atletas?.telefono_emergencia ? <details>
                          <summary className="cursor-pointer py-2 font-medium">Ver teléfonos</summary>
                          {i.atletas.telefono && <a className="block py-2" href={'tel:' + i.atletas.telefono.replace(/[^+0-9]/g,'')}>{i.atletas.telefono}</a>}
                          {i.atletas.telefono_emergencia && <a className="block py-2" href={'tel:' + i.atletas.telefono_emergencia.replace(/[^+0-9]/g,'')}>Emergencia · {i.atletas.telefono_emergencia}</a>}
                        </details> : '—'}
                      </td>
                      <td role="cell" className="px-3 py-3"><span data-record-label aria-hidden="true">Talla</span>
                        <p className="font-bold text-slate-900">{i.atletas?.talla_playera || '-'}</p>

                      </td>
                      <td role="cell" className="px-3 py-3"><span data-record-label aria-hidden="true">Paquete y pago</span>
                        <span className="text-slate-700 font-medium block line-clamp-1">{i.paquete_comprado}</span>
                        <span className="text-xs text-slate-600 mt-1 block">{describePago(i)}</span>
                        <span className={i.entry_allowed === true ? "text-xs text-green-800 block" : "text-xs text-amber-800 block"}>{i.entry_allowed === true ? 'Acceso vigente' : 'Acceso por revisar'}</span>
                      </td>

                      <td role="cell" className="px-3 py-3 text-xs text-slate-600"><span data-record-label aria-hidden="true">Registro</span>
                        {i.perfiles?.nombre_completo || (i.monto_pagado === 'WP / Online' ? 'WordPress / Online' : 'Sin responsable registrado')}
                        <p className="mt-1">{new Date(i.created_at).toLocaleDateString('es-MX')}</p>
                      </td>

                      <td data-record-cell="actions" role="cell" className="px-3 py-3 text-right">
                        <div className="flex flex-wrap justify-end gap-2">
                          {i.folio_asignado && <button type="button" data-actv-command="text" disabled={exporting} onClick={() => onReviewKit(i.folio_asignado, i.kit_entregado === true)}>{i.kit_entregado ? 'Ver entrega' : 'Ver kit'}</button>}
                          <button data-actv-command="secondary" disabled={!puedeReimprimir(i)} onClick={() => reimprimirTicket(i)} aria-label={`Consultar recibo del folio ${i.folio_asignado}`}>
                            <Printer size={16} aria-hidden="true" /> Recibo
                          </button>
                        </div>
                      </td>
                    </tr>
                  )})}
                </tbody>
              </table>
            </div>
            {inscripciones.length === 0 && (
              <p className="px-3 py-6 text-sm text-slate-600">{busqueda.trim() ? 'No hay registros que coincidan con tu búsqueda.' : 'Todavía no hay inscripciones registradas en esta carrera.'}</p>
            )}
          </div>

          {/* PAGINACIÓN */}
          {inscripciones.length > 0 && (
            <div className="flex flex-wrap justify-between items-center gap-3 no-print mt-3">
              <p className="text-sm text-slate-600">
                Mostrando <span className="text-slate-900">{indexPrimeraInscripcion + 1}</span> a <span className="text-slate-900">{Math.min(indexUltimaInscripcion, serverTotal)}</span> de <span className="text-slate-900">{serverTotal}</span> inscripciones
              </p>
              {totalPaginas > 1 && <div className="flex items-center gap-2">
                <button data-actv-command="icon" aria-label="Página anterior"
                  onClick={() => setPaginaActual(prev => Math.max(prev - 1, 1))}
                  disabled={paginaActual === 1}
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>

                <div className="flex items-center text-sm text-slate-700">
                  <span className="mr-2">Página</span>
                  <div className="relative">
                     <select data-actv-field aria-label="Página del reporte"
                      value={paginaActual}
                      onChange={(e) => setPaginaActual(Number(e.target.value))}
                      className="actv-control pr-7 text-sm"
                    >
                      {Array.from({ length: totalPaginas }, (_, i) => (
                        <option key={i + 1} value={i + 1}>{i + 1}</option>
                      ))}
                    </select>
                    <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 h-3 w-3 text-slate-400 pointer-events-none" />
                  </div>
                  <span className="ml-2">/ {totalPaginas}</span>
                </div>

                <button data-actv-command="icon" aria-label="Página siguiente"
                  onClick={() => setPaginaActual(prev => Math.min(prev + 1, totalPaginas))}
                  disabled={paginaActual === totalPaginas}
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </div>}
            </div>
          )}
        </>
      )}

      {/* ✅ MODAL: HISTORIAL DEL ATLETA */}
      {isMounted && atletaHistorial && createPortal(
        <OperationsDialog label="Historial del corredor" icon={History} closeLabel="Cerrar historial" subtitle={capitalizarNombres(atletaHistorial.atleta.nombre) + " " + capitalizarNombres(atletaHistorial.atleta.apellido)} wide error={actionError} onDismiss={() => { cerrarHistorial(); setActionError(""); }}>
          <div className="min-w-0">

            <div className="mb-4 flex-shrink-0">
              <div className="relative">
                <ArrowUpDown className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                 <select data-actv-field aria-label="Ordenar historial"
                  className="w-full bg-slate-50 border border-slate-200 p-3 pl-11 rounded-lg text-sm text-slate-900 font-bold appearance-none cursor-pointer focus:border-[var(--actv-action)]"
                  value={ordenHistorial}
                  onChange={(e) => setOrdenHistorial(e.target.value)}
                >
                  <option value="reciente">Más recientes primero</option>
                  <option value="antiguo">Más antiguas primero</option>
                  <option value="az">A - Z (Por nombre de carrera)</option>
                  <option value="za">Z - A (Por nombre de carrera)</option>
                </select>
                <ChevronDown className="absolute right-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
              </div>
            </div>

            {/* ✅ LISTA DE CARRERAS CON BOTÓN DE REIMPRESIÓN INCORPORADO */}
            <div className="space-y-3 flex-1 overflow-y-auto custom-scrollbar pr-1">
              {errorHistorial ? <p role="alert" className="actv-feedback">{errorHistorial}</p>
                : cargandoHistorial ? <p role="status" className="actv-feedback py-8 text-sm">Consultando historial…</p>
                : !historialProcesado.length ? <p className="py-8 text-sm">No hay carreras disponibles en este historial.</p>
                : historialProcesado.map((insc) => (
                <div key={insc.id} className="border-b border-slate-200 py-3 flex flex-col gap-2">
                  <div className="flex justify-between items-start mb-2">
                    <h4 className="font-bold text-slate-900 text-sm leading-tight pr-2">{insc.eventos?.nombre_carrera}</h4>
                    <span className="font-mono font-semibold text-slate-900 text-sm">{insc.folio_asignado}</span>
                  </div>
                  <div className="flex items-center text-xs text-slate-600">
                    <Calendar className="w-3 h-3 mr-1" />
                    {insc.eventos?.fecha ? new Date(insc.eventos?.fecha + 'T12:00:00').toLocaleDateString('es-MX', {day: '2-digit', month: 'short', year: 'numeric'}) : 'Sin fecha'}
                  </div>
                  <div className="flex justify-between items-center text-sm">
                    <div>
                      <span className="text-slate-600 font-medium block">{insc.paquete_comprado}</span>
                      <span className="font-bold text-slate-600 mt-0.5 block">{describePago(insc)}</span>
                    </div>
                    <button data-actv-command="text"
                      disabled={!puedeReimprimir(insc)}
                      onClick={() => reimprimirTicket(insc)}
                    >
                      <Printer className="w-3.5 h-3.5 mr-1.5" /> Ticket
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </OperationsDialog>,
        document.body
      )}

      {/* ✅ POPUP IMPRESIÓN REPORTE (z-index ajustado a 999999 para sobreponerse al historial) */}
      {ticketReciente && <SaleReceipt receipt={ticketReciente} onReviewFolio={folio => { setTicketReciente(null); onReviewFolio(folio); }} onClose={() => setTicketReciente(null)} />}

    </section>
  );
}
