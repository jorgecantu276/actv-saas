'use client';


import { useClientReady } from '../lib/use-client-ready';
import type { Registration, StaffScreenProps } from '../lib/legacy-types';
import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { paymentPath } from '@/lib/actv-payment-paths';
import { createPortal } from 'react-dom';
import { useOperationsHistory } from '../lib/use-operations-history';
import OperationsDialog from './OperationsDialog';
import { supabase } from '../lib/supabase';
import SaleReceipt from './SaleReceipt';
import { loadSaleReceipt, type SaleReceipt as SaleReceiptData } from '../lib/sale-receipt';
import { Search, Download, UserCheck, ArrowUpDown, X, FileSpreadsheet, Printer, ChevronLeft, ChevronRight, ChevronDown, History, Calendar } from 'lucide-react';
import { describePago, puedeReimprimir } from '../lib/eligibilidadFolio';

// ✅ FUNCIÓN: Capitaliza la primera letra de cada palabra
const capitalizarNombres = (texto: string | null | undefined) => {
  if (!texto) return '';
  return texto
    .toLowerCase()
    .split(' ')
    .map(palabra => palabra.charAt(0).toUpperCase() + palabra.slice(1))
    .join(' ');
};



const calcularEdadNumero = (fechaNacimiento: string | undefined, fechaEvento: string | undefined) => {
  if (!fechaNacimiento || !fechaEvento) return null;
  const nac = new Date(fechaNacimiento);
  const ev = new Date(fechaEvento);
  let edad = ev.getFullYear() - nac.getFullYear();
  const m = ev.getMonth() - nac.getMonth();
  if (m < 0 || (m === 0 && ev.getDate() < nac.getDate())) {
    edad--;
  }
  return isNaN(edad) ? null : edad;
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

export default function TabReportes({ eventos, userRole }: Pick<StaffScreenProps, 'eventos' | 'userRole' | 'userId'>) {
  const isMounted = useClientReady();

  const [inscripciones, setInscripciones] = useState<Registration[]>([]);
  const [serverTotal, setServerTotal] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [exporting, setExporting] = useState(false);

  const [filtroEvento, setFiltroEvento] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const [orden, setOrden] = useState('fecha_desc');
  const [loadedQuery, setLoadedQuery] = useState('');

  const [paginaActual, setPaginaActual] = useState(1);
  const inscripcionesPorPagina = 25;
  const cambiarBusqueda = (value: string) => { setBusqueda(value); setPaginaActual(1); };
  const cambiarFiltroEvento = (value: string) => { setFiltroEvento(value); setPaginaActual(1); };
  const cambiarOrden = (value: string) => { setOrden(value); setPaginaActual(1); };

  // ESTADOS PARA EL HISTORIAL DEL ATLETA
  const { history: atletaHistorial, loading: cargandoHistorial, error: errorHistorial, open: abrirHistorial, close: cerrarHistorial } = useOperationsHistory();
  const [ordenHistorial, setOrdenHistorial] = useState('reciente');


  const [ticketReciente, setTicketReciente] = useState<SaleReceiptData | null>(null);

  const event = eventos.find((item) => item.id === filtroEvento) ?? eventos[0];
  const eventId = event?.id ?? '';
  const query = JSON.stringify([eventId, busqueda, orden, paginaActual]);
  const cargando = query !== loadedQuery;
  const consultarDatosSeguros = useCallback(async (offset = 0, limit = 25) => {
    if (!eventId) return { rows: [] as Registration[], total: 0 };
    const { data, error } = await supabase.rpc('actv_operations_roster', {
      p_event_id: eventId, p_query: busqueda, p_offset: offset, p_limit: limit, p_sort: orden,
    });
    if (error) throw new Error(error.message);
    return data as { rows: Registration[]; total: number };
  }, [eventId, busqueda, orden]);
  useEffect(() => {
    let active = true;
    void consultarDatosSeguros((paginaActual - 1) * inscripcionesPorPagina).then(data => {
      if (!active) return;
      setInscripciones(data.rows); setServerTotal(data.total); setLoadError('');
      setLoadedQuery(query);
    }).catch(error => { if (active) { setInscripciones([]); setServerTotal(0); setLoadError(error.message); setLoadedQuery(query); } });
    return () => { active = false; };
  }, [consultarDatosSeguros, paginaActual, query]);
  const inscritosProcesados = inscripciones;
  const totalPaginas = Math.ceil(serverTotal / inscripcionesPorPagina);
  const indexUltimaInscripcion = paginaActual * inscripcionesPorPagina;
  const indexPrimeraInscripcion = indexUltimaInscripcion - inscripcionesPorPagina;
  const inscritosPaginados = inscritosProcesados;
  const exportRows = async () => {
    const rows: Registration[] = [];
    for (let offset = 0;; offset += 100) {
      const page = await consultarDatosSeguros(offset, 100);
      rows.push(...page.rows);
      if (rows.length >= page.total || !page.rows.length) return rows;
    }
  };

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
  const exportReport = async (format: 'csv' | 'xls') => {
    if (exporting) return;
    setExporting(true);
    try {
      const data = await exportRows();
      const headers = ['Folio', 'Fecha de Registro', 'Nombres', 'Apellidos', 'Fecha de Nacimiento', 'Edad al Evento', 'Categoría', 'Teléfono', 'Emergencia', 'Club/Equipo', 'Ciudad', 'Género', 'Talla', 'Paquete', 'Cajero', 'Importe registrado', 'Estado del pago', 'Carrera'];
      const rows = data.map(i => {
        const age = calcularEdadNumero(i.atletas?.fecha_nacimiento, i.eventos?.fecha);
        return [i.folio_asignado, new Date(i.created_at).toLocaleDateString('es-MX'), capitalizarNombres(i.atletas?.nombre), capitalizarNombres(i.atletas?.apellido),
          i.atletas?.fecha_nacimiento ?? 'N/A', age ?? 'N/A', obtenerCategoria(age), i.atletas?.telefono ?? '', i.atletas?.telefono_emergencia ?? '',
          i.atletas?.club ?? '', i.atletas?.ciudad ?? '', i.atletas?.genero ?? '', i.atletas?.talla_playera ?? '', i.paquete_comprado ?? '',
          i.perfiles?.nombre_completo ?? 'No registrado', i.monto_pagado ?? '', i.actv_eligible === null ? 'Histórico sin validar' : i.actv_eligible ? 'Vigente' : 'No vigente', i.eventos?.nombre_carrera ?? ''];
      });
      const text = (value: unknown) => String(value ?? '');
      const cell = (value: unknown) => { const raw = text(value); return /^[=+@-]/.test(raw) ? "'" + raw : raw; };
      const csv = [headers, ...rows].map(row => row.map(value => '"' + cell(value).replaceAll('"', '""') + '"').join(',')).join('\n');
      const html = (value: unknown) => cell(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
      const table = '<html><head><meta charset="utf-8" /></head><body><table><tr>' + headers.map(value => '<th>' + html(value) + '</th>').join('') + '</tr>' + rows.map(row => '<tr>' + row.map(value => '<td>' + html(value) + '</td>').join('') + '</tr>').join('') + '</table></body></html>';
      const blob = new Blob(['\uFEFF' + (format === 'csv' ? csv : table)], { type: format === 'csv' ? 'text/csv;charset=utf-8;' : 'application/vnd.ms-excel;charset=utf-8;' });
      const url = URL.createObjectURL(blob), link = document.createElement('a');
      const raceName = event?.nombre_carrera.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
      link.href = url; link.download = 'Reporte_ACTV_' + (raceName || 'carrera') + '_' + Date.now() + '.' + format;
      document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
    } catch (error) { alert(error instanceof Error ? error.message : 'No se pudo exportar.'); }
    finally { setExporting(false); }
  };
  const exportarCSV = () => exportReport('csv');
  const exportarXLSX = () => exportReport('xls');

  const reimprimirTicket = async (inscripcion: Registration) => {
    try {
      setTicketReciente(await loadSaleReceipt({ p_registration_id: inscripcion.id }));
    } catch (error) { alert(error instanceof Error ? error.message : 'Recibo no disponible.'); }
  };



  return (
    <section className="actv-reveal space-y-8">



      {userRole === 'Administrador' && event && <Link href={paymentPath({ eventId: event.id }, true)} data-actv-nav-item="tabs" className="no-print w-fit px-2 text-sm font-semibold text-[var(--actv-focus)]">
        Ver pagos de esta carrera <span aria-hidden="true">↗</span>
      </Link>}

      {loadError && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-800">{loadError}</p>}
      {exporting && <p role="status">Preparando todas las páginas de la exportación…</p>}
      {/* CABECERA ENTERPRISE */}
      <div className="bg-white p-6 md:p-8 rounded-3xl shadow-sm ring-1 ring-slate-200 no-print">
        <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-6">
          <div>
            <h2 className="text-xl font-black text-slate-900 tracking-tight flex items-center">
              <UserCheck className="mr-2.5 text-blue-600 w-6 h-6" aria-hidden="true" /> Reporte de inscripciones
            </h2>
            <p className="mt-1 text-sm font-semibold">{event?.nombre_carrera ?? 'No hay una carrera disponible'}</p>
            {event && <p className="mt-1 text-sm text-slate-600">La exportación incluye todos los resultados de esta carrera que coinciden con la búsqueda.</p>}
          </div>

          <div className="flex flex-wrap gap-3 w-full xl:w-auto">
            {(userRole === 'Administrador' || userRole === 'Moderador') && (
              <>
                <button data-actv-command="secondary" disabled={exporting || cargando || !serverTotal || Boolean(loadError)} onClick={() => void exportarCSV()} className="flex-1 md:flex-none">
                  <Download className="w-4 h-4 mr-2 text-green-600" /> Exportar CSV
                </button>
                <button data-actv-command="secondary" disabled={exporting || cargando || !serverTotal || Boolean(loadError)} onClick={() => void exportarXLSX()} className="flex-1 md:flex-none">
                  <FileSpreadsheet className="w-4 h-4 mr-2 text-indigo-600" /> Exportar Excel
                </button>
              </>
            )}
          </div>
        </div>

        {/* FILTROS */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-8">
          <div className="relative group">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 group-focus-within:text-slate-900 transition-colors" />
            <input data-actv-field
              type="text"
              aria-label="Buscar en esta carrera por nombre o folio"
              placeholder="Buscar nombre o folio..."
              className="w-full bg-slate-50 border border-slate-200 p-3 pl-11 rounded-xl text-sm focus:border-slate-400 text-slate-900 placeholder:text-slate-400 font-medium"
              value={busqueda}
              onChange={(e) => cambiarBusqueda(e.target.value)}
            />
          </div>

          <div className="relative">
            <select data-actv-field
              className="w-full bg-slate-50 border border-slate-200 p-3 px-4 rounded-xl text-sm text-slate-900 font-bold appearance-none cursor-pointer focus:border-slate-400"
              aria-label="Carrera del reporte"
              value={eventId}
              disabled={eventos.length < 2}
              onChange={(e) => cambiarFiltroEvento(e.target.value)}
            >
              {!event && <option value="">Sin carrera disponible</option>}
              {eventos.map((ev) => <option key={ev.id} value={ev.id}>{ev.nombre_carrera}</option>)}
            </select>
            <ChevronDown className="absolute right-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
          </div>

          <div className="relative">
            <ArrowUpDown className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
            <select data-actv-field
              className="w-full bg-slate-50 border border-slate-200 p-3 pl-11 rounded-xl text-sm text-slate-900 font-bold appearance-none cursor-pointer focus:border-slate-400"
              value={orden}
              aria-label="Ordenar inscripciones"
              onChange={(e) => cambiarOrden(e.target.value)}
            >
              <option value="fecha_desc">Registro (Más recientes)</option>
              <option value="fecha_asc">Registro (Más antiguos)</option>
              <option value="folio_asc">Folio (Menor a Mayor)</option>
              <option value="nombre_asc">Nombre (A - Z)</option>
            </select>
            <ChevronDown className="absolute right-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
          </div>
        </div>
      </div>

      {cargando ? (
        <div role="status" className="py-20 text-center text-slate-600 text-sm">Consultando inscripciones…</div>
      ) : (
        <>
          {/* TABLA ESTILO ENTERPRISE */}
          <div className="bg-white rounded-3xl ring-1 ring-slate-200 overflow-hidden shadow-sm no-print">
            <div data-actv-record-region className="overflow-x-auto">
              <table data-actv-records role="table" aria-label="Resultados del reporte de inscripciones" className="w-full text-left text-sm ">
                <thead role="rowgroup">
                  <tr role="row" className="bg-slate-50/50 border-b border-slate-100">
                    <th role="columnheader" className="px-6 py-4 font-bold text-slate-400 uppercase text-[10px] tracking-widest">Fecha</th>
                    <th role="columnheader" className="px-6 py-4 font-bold text-slate-400 uppercase text-[10px] tracking-widest">Folio</th>
                    <th role="columnheader" className="px-6 py-4 font-bold text-slate-400 uppercase text-[10px] tracking-widest">Corredor / Carrera</th>
                    <th role="columnheader" className="px-6 py-4 font-bold text-slate-400 uppercase text-[10px] tracking-widest">Edad / Cat.</th>
                    <th role="columnheader" className="px-6 py-4 font-bold text-slate-400 uppercase text-[10px] tracking-widest">Club</th>
                    <th role="columnheader" className="px-6 py-4 font-bold text-slate-400 uppercase text-[10px] tracking-widest">Contacto</th>
                    <th role="columnheader" className="px-6 py-4 font-bold text-slate-400 uppercase text-[10px] tracking-widest">Talla / Gen</th>
                    <th role="columnheader" className="px-6 py-4 font-bold text-slate-400 uppercase text-[10px] tracking-widest">Paquete / Pago</th>
                    <th role="columnheader" className="px-6 py-4 font-bold text-slate-400 uppercase text-[10px] tracking-widest">Cajero</th>
                    <th role="columnheader" className="px-6 py-4 font-bold text-slate-400 uppercase text-[10px] tracking-widest text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody role="rowgroup" className="divide-y divide-slate-50">
                  {inscritosPaginados.map((i) => {
                    const edadNumerica = calcularEdadNumero(i.atletas?.fecha_nacimiento, i.eventos?.fecha);
                    const categoriaTxt = obtenerCategoria(edadNumerica);
                    const isMujer = i.atletas?.genero === 'Mujer';
                    const colorCategoria = isMujer ? '#e75488' : '#0767ff';

                    return (
                    <tr role="row" key={i.id} className="hover:bg-slate-50/80 transition-colors group">
                      <td role="cell" className="px-6 py-4 text-slate-500 font-medium"><span data-record-label aria-hidden="true">Fecha</span>{new Date(i.created_at).toLocaleDateString('es-MX')}</td>
                      <td role="cell" className="px-6 py-4 font-black text-red-600 text-base"><span data-record-label aria-hidden="true">Folio</span>{i.folio_asignado}</td>
                      <td data-record-cell="title" role="cell" className="px-6 py-4">
                        <button data-actv-command="text"
                          onClick={event => { event.currentTarget.focus({ preventScroll: true }); verHistorial(i.atleta_id, i.atletas); }}
                        >
                          {capitalizarNombres(i.atletas?.nombre)} {capitalizarNombres(i.atletas?.apellido)}
                        </button>
                        <p className="text-[10px] text-slate-500 font-medium mt-0.5 line-clamp-1">{i.eventos?.nombre_carrera}</p>
                      </td>

                      <td role="cell" className="px-6 py-4"><span data-record-label aria-hidden="true">Edad y categoría</span>
                        <p className="font-black text-slate-700">{edadNumerica !== null ? `${edadNumerica} años` : 'N/A'}</p>
                        <span style={{ backgroundColor: colorCategoria }} className="inline-block text-[9px] text-white px-2 py-0.5 mt-1 rounded-md font-bold uppercase tracking-wider shadow-sm">
                          {categoriaTxt}
                        </span>
                      </td>

                      <td role="cell" className="px-6 py-4 text-slate-700 font-bold"><span data-record-label aria-hidden="true">Club</span>{i.atletas?.club || 'Libre'}</td>
                      <td role="cell" className="px-6 py-4 text-slate-600 font-medium"><span data-record-label aria-hidden="true">Contacto</span>
                        {i.atletas?.telefono || '-'}
                        <span className="block text-[9px] text-red-500 font-bold uppercase mt-1">Emer: {i.atletas?.telefono_emergencia || '-'}</span>
                      </td>
                      <td role="cell" className="px-6 py-4"><span data-record-label aria-hidden="true">Talla y género</span>
                        <p className="font-bold text-slate-900">{i.atletas?.talla_playera || '-'}</p>
                        <p className="text-[10px] text-slate-400 mt-1 uppercase">{i.atletas?.genero || '-'}</p>
                      </td>
                      <td role="cell" className="px-6 py-4"><span data-record-label aria-hidden="true">Paquete y pago</span>
                        <span className="text-slate-700 font-medium block line-clamp-1">{i.paquete_comprado}</span>
                        <span className="text-[10px] text-slate-600 font-black mt-1 block">{describePago(i)}</span>
                      </td>

                      <td role="cell" className="px-6 py-4 text-[10px] font-black text-slate-500 uppercase"><span data-record-label aria-hidden="true">Cajero</span>
                        {i.monto_pagado === 'WP / Online' ? <span className="text-blue-600 bg-blue-50 px-2 py-1 rounded">WordPress</span> : (i.perfiles?.nombre_completo || 'Sistema Web')}
                      </td>

                      <td data-record-cell="actions" role="cell" className="px-6 py-4 text-right">
                        <div className="flex justify-end gap-2">
                          <button data-actv-command="icon" disabled={!puedeReimprimir(i)} onClick={() => reimprimirTicket(i)} title="Consultar recibo" aria-label={`Consultar recibo del folio ${i.folio_asignado}`}>
                            <Printer className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )})}
                </tbody>
              </table>
            </div>
            {inscritosProcesados.length === 0 && (
              <div className="px-4 py-8 text-center">
                <UserCheck className="w-12 h-12 text-slate-200 mx-auto mb-4" />
                <p className="text-slate-400 font-bold tracking-tight">No hay registros que coincidan con tu búsqueda.</p>
              </div>
            )}
          </div>

          {/* PAGINACIÓN */}
          {inscritosProcesados.length > 0 && (
            <div className="flex flex-col sm:flex-row justify-between items-center bg-white p-5 rounded-3xl ring-1 ring-slate-200 shadow-sm gap-4 no-print mt-6">
              <p className="text-xs text-slate-500 font-bold">
                Mostrando <span className="text-slate-900">{indexPrimeraInscripcion + 1}</span> a <span className="text-slate-900">{Math.min(indexUltimaInscripcion, serverTotal)}</span> de <span className="text-blue-600">{serverTotal}</span> inscripciones
              </p>
              <div className="flex items-center gap-2">
                <button data-actv-command="icon" aria-label="Página anterior"
                  onClick={() => setPaginaActual(prev => Math.max(prev - 1, 1))}
                  disabled={paginaActual === 1}
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>

                <div className="flex items-center bg-slate-50 border border-slate-200 rounded-xl px-3 py-1 text-[11px] font-black text-slate-700 tracking-widest uppercase">
                  <span className="mr-2">Página</span>
                  <div className="relative">
                     <select data-actv-field aria-label="Página del reporte"
                      value={paginaActual}
                      onChange={(e) => setPaginaActual(Number(e.target.value))}
                      className="bg-white border border-slate-200 rounded-lg py-1.5 pl-3 pr-7 text-xs font-bold text-slate-900 appearance-none cursor-pointer focus:border-slate-400 shadow-sm"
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
              </div>
            </div>
          )}
        </>
      )}

      {/* ✅ MODAL: HISTORIAL DEL ATLETA */}
      {isMounted && atletaHistorial && createPortal(
        <OperationsDialog label="Historial del corredor" wide onDismiss={cerrarHistorial}>
          <div className="min-w-0">

            <button data-actv-command="icon" aria-label="Cerrar historial" type="button" onClick={cerrarHistorial} className="absolute top-5 right-5 sm:top-6 sm:right-6 z-20"><X size={20}/></button>

            <div className="mb-6 pr-8 flex-shrink-0">
              <div className="bg-indigo-50 w-12 h-12 rounded-2xl flex items-center justify-center mb-4 border border-indigo-100">
                <History className="w-6 h-6 text-indigo-600"/>
              </div>
              <h3 className="text-xl font-black text-slate-900 tracking-tight leading-none">Historial de Carreras</h3>
              <p className="text-sm font-bold text-indigo-600 mt-2">{capitalizarNombres(atletaHistorial.atleta.nombre)} {capitalizarNombres(atletaHistorial.atleta.apellido)}</p>
            </div>

            <div className="mb-4 flex-shrink-0">
              <div className="relative">
                <ArrowUpDown className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                 <select data-actv-field aria-label="Ordenar historial"
                  className="w-full bg-slate-50 border border-slate-200 p-3 pl-11 rounded-xl text-sm text-slate-900 font-bold appearance-none cursor-pointer focus:border-slate-400"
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
                <div key={insc.id} className="bg-slate-50 border border-slate-200 p-4 rounded-2xl flex flex-col hover:border-slate-300 transition-colors">
                  <div className="flex justify-between items-start mb-2">
                    <h4 className="font-bold text-slate-900 text-sm leading-tight pr-2">{insc.eventos?.nombre_carrera}</h4>
                    <span className="font-black text-red-600 text-sm bg-white px-2 py-0.5 rounded border border-slate-100 shadow-sm">{insc.folio_asignado}</span>
                  </div>
                  <div className="flex items-center text-[10px] text-slate-500 font-bold uppercase tracking-wider mb-2">
                    <Calendar className="w-3 h-3 mr-1" />
                    {insc.eventos?.fecha ? new Date(insc.eventos?.fecha + 'T12:00:00').toLocaleDateString('es-MX', {day: '2-digit', month: 'short', year: 'numeric'}) : 'Sin fecha'}
                  </div>
                  <div className="flex justify-between items-end text-xs mt-auto pt-3 border-t border-slate-200">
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
      {ticketReciente && <SaleReceipt receipt={ticketReciente} onClose={() => setTicketReciente(null)} />}

    </section>
  );
}
