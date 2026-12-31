'use client';


import { ageOnCivilDate } from '../../lib/civil-age';
import { useClientReady } from '../../shared/ui/use-client-ready';
import type { Athlete, Registration, StaffScreenProps } from './staff-types';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useOperationsHistory } from './use-operations-history';
import OperationsDialog, { OperationsConfirm } from '../../shared/ui/OperationsDialog';
import { supabase } from '../../shared/supabase/client';
import { readExportSnapshot, spreadsheetCell } from './complete-export';
import type { AthleteDirectoryFilters } from './athlete-directory';
import SaleReceipt from '../point-of-sale/SaleReceipt';
import { loadSaleReceipt, type SaleReceipt as SaleReceiptData } from '../point-of-sale/sale-receipt';
import { staffPhoneEntry } from './staff-athlete-intake';
import { describePago, puedeReimprimir } from '../payments/eligibilidadFolio';
import { Download, Users, Edit, Trash2, ArrowUpDown, Mail, Phone, MapPin, Award, Calendar, Timer, FileSpreadsheet, UserCircle, ChevronDown, History, Printer } from 'lucide-react';

// ✅ FUNCIÓN: Capitaliza la primera letra de cada palabra
const capitalizarNombres = (texto: string | null | undefined) => {
  if (!texto) return '';
  return texto
    .toLowerCase()
    .split(' ')
    .map(palabra => palabra.charAt(0).toUpperCase() + palabra.slice(1))
    .join(' ');
};

const calcularEdadActual = (fechaNacimiento: string) => {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Matamoros', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return ageOnCivilDate(fechaNacimiento, today);
};

export default function TabListaAtletas({ atletas, clubes, recargarDatos, onAddAthlete, filters, manager }: Pick<StaffScreenProps, 'atletas' | 'clubes' | 'recargarDatos'> & { onAddAthlete?: () => void; filters: AthleteDirectoryFilters; manager: boolean }) {
  const isMounted = useClientReady();


  // ✅ ESTADOS PARA EL HISTORIAL Y TICKETS
  const { history: atletaHistorial, loading: cargandoHistorial, error: errorHistorial, open: abrirHistorial, close: cerrarHistorial } = useOperationsHistory();
  const [expandedAthlete, setExpandedAthlete] = useState<string | null>(null);
  const [ordenHistorial, setOrdenHistorial] = useState('reciente');
  const [actionError, setActionError] = useState("");
  const [ticketReciente, setTicketReciente] = useState<SaleReceiptData | null>(null);


  const [editando, setEditando] = useState<Athlete | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [formEdicion, setFormEdicion] = useState<Partial<Athlete>>({});

  const exportRequest = useRef<AbortController | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState('');
  const [exportError, setExportError] = useState('');
  useEffect(() => () => exportRequest.current?.abort(), [filters]);


  // =======================================================
  // ✅ LOGICA PARA CARGAR EL HISTORIAL BAJO DEMANDA
  // =======================================================
  const verHistorial = (id: string, atleta: Registration['atletas']) => {
    setOrdenHistorial('reciente');
    void abrirHistorial(id, atleta);
  };

  const historialProcesado = atletaHistorial ? [...atletaHistorial.inscripciones] : [];
  const historyEventCounts = new Map<string, number>();
  for (const registration of historialProcesado) {
    if (registration.evento_id) historyEventCounts.set(registration.evento_id, (historyEventCounts.get(registration.evento_id) ?? 0) + 1);
  }
  const repeatedEventGroups = [...historyEventCounts.values()].filter(count => count > 1).length;
  historialProcesado.sort((a, b) => {
    if (ordenHistorial === 'reciente') return new Date(b.eventos?.fecha || 0).getTime() - new Date(a.eventos?.fecha || 0).getTime();
    if (ordenHistorial === 'antiguo') return new Date(a.eventos?.fecha || 0).getTime() - new Date(b.eventos?.fecha || 0).getTime();
    if (ordenHistorial === 'az') return (a.eventos?.nombre_carrera || '').localeCompare(b.eventos?.nombre_carrera || '');
    if (ordenHistorial === 'za') return (b.eventos?.nombre_carrera || '').localeCompare(a.eventos?.nombre_carrera || '');
    return 0;
  });

  // =======================================================
  // ✅ LOGICA PARA REIMPRIMIR TICKETS
  // =======================================================
  const reimprimirTicket = async (inscripcion: Registration) => {
    try {
      setTicketReciente(await loadSaleReceipt({ p_registration_id: inscripcion.id }));
    } catch (error) { setActionError(error instanceof Error ? error.message : 'Recibo no disponible.'); }
  };



  const exportDirectory = async (format: 'csv' | 'xls') => {
    if (exportRequest.current) return;
    const controller = new AbortController();
    exportRequest.current = controller;
    setExporting(true);
    setExportStatus('Consultando todos los resultados…');
    setExportError('');
    try {
      const exportAthletes = await readExportSnapshot<Athlete>({ p_kind: 'athletes', p_query: filters.query,
        p_club: filters.club, p_sort: filters.sort }, controller.signal);
      if (!exportAthletes.length) {
        setExportStatus('No hay atletas que coincidan con la búsqueda y el club seleccionado.');
        return;
      }
      const headers = ['Nombre', 'Apellido', 'Edad', 'Género', 'Club', 'Ciudad', 'Teléfono', 'Email', 'Talla', 'PR 5K', 'PR 10K', 'PR 21K', 'PR 42K'];
      const rows = exportAthletes.map(a => [
        capitalizarNombres(a.nombre), capitalizarNombres(a.apellido), calcularEdadActual(a.fecha_nacimiento),
        a.genero, a.club, a.ciudad, a.telefono, a.email, a.talla_playera, a.pr_5k, a.pr_10k, a.pr_21k, a.pr_42k,
      ]);
      const html = (value: unknown) => spreadsheetCell(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
      const content = format === 'csv'
        ? [headers, ...rows].map(row => row.map(value => '"' + spreadsheetCell(value).replaceAll('"', '""') + '"').join(',')).join('\n')
        : '<html><head><meta charset="utf-8" /></head><body><table><tr>' + headers.map(value => '<th>' + html(value) + '</th>').join('') + '</tr>' + rows.map(row => '<tr>' + row.map(value => '<td>' + html(value) + '</td>').join('') + '</tr>').join('') + '</table></body></html>';
      const type = format === 'csv' ? 'text/csv;charset=utf-8' : 'application/vnd.ms-excel;charset=utf-8';
      const url = URL.createObjectURL(new Blob(['\uFEFF' + content], { type }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `Padron_Atletas_ACTV.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setExportStatus(`${exportAthletes.length} atletas incluidos en el archivo.`);
    } catch (error) {
      if (!controller.signal.aborted) {
        setExportStatus('');
        setExportError(error instanceof Error ? error.message : 'No se pudo completar la exportación.');
      }
    } finally {
      if (exportRequest.current === controller) {
        exportRequest.current = null;
        setExporting(false);
        if (controller.signal.aborted) setExportStatus('');
      }
    }
  };

  const [deleteAthlete, setDeleteAthlete] = useState<{id: string; nombre: string} | null>(null);
  const eliminarAtleta = async (id: string) => {
    const { data, error } = await supabase.from('atletas').delete().eq('id', id).select('id').maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error('No se pudo eliminar el perfil. Revisa tus permisos y actualiza el padrón.');
    recargarDatos();
  };

  const abrirEdicion = (atleta: Athlete) => {
    setActionError("");
    setEditando(atleta);
    setFormEdicion({ ...atleta });
  };

  const handleChangeEdicion = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setFormEdicion({ ...formEdicion, [e.target.name]: e.target.value });
  };

  const guardarEdicion = async (e: React.FormEvent) => {
    e.preventDefault();
    setGuardando(true);
    const fields = ['nombre', 'apellido', 'fecha_nacimiento', 'genero', 'club', 'talla_playera', 'telefono', 'telefono_emergencia', 'ciudad', 'email', 'pr_5k', 'pr_10k', 'pr_21k', 'pr_42k'] as const;
    const optionalFields = new Set<string>(['email', 'pr_5k', 'pr_10k', 'pr_21k', 'pr_42k']);
    const datosParaEnviar: Record<string, string | null> = {};
    for (const field of fields) {
      const value = formEdicion[field];
      if (value !== undefined && value !== editando?.[field]) {
        if (field === 'telefono' || field === 'telefono_emergencia') {
          const phone = staffPhoneEntry(value);
          if (!phone) {
            setActionError('Revisa el teléfono editado. Usa 10 dígitos o el número completo con clave +52 o +1.');
            setGuardando(false);
            return;
          }
          datosParaEnviar[field] = phone.country + phone.national;
        } else {
          datosParaEnviar[field] = optionalFields.has(field) && !value.trim() ? null : value;
        }
      }
    }
    if (!Object.keys(datosParaEnviar).length) {
      setEditando(null);
      setGuardando(false);
      return;
    }

    const { data, error } = await supabase.from('atletas').update(datosParaEnviar).eq('id', formEdicion.id).select('id').maybeSingle();
    if (error || !data) setActionError('No se confirmó la edición del perfil. Actualiza el padrón y revisa tus permisos.');
    else { setEditando(null); if (recargarDatos) recargarDatos(); }
    setGuardando(false);
  };

  const clubesOrdenados = [...(clubes || [])].sort((a, b) => {
    const nombreA = String(a?.nombre || '').trim();
    const nombreB = String(b?.nombre || '').trim();
    return nombreA.localeCompare(nombreB, 'es', { numeric: true, sensitivity: 'base' });
  });

  return (
    <section className="space-y-4">
      {onAddAthlete && <div className="flex justify-end"><button data-actv-command="primary" type="button" onClick={onAddAthlete}><UserCircle size={18} aria-hidden="true" /> Registrar atleta</button></div>}
      {actionError && !atletaHistorial && !editando && <p role="alert" className="actv-feedback" data-console-feedback="error">{actionError}</p>}

      {/* ESTILOS DE IMPRESIÓN */}


      {manager && <div className="no-print space-y-2">
        <p className="text-sm text-slate-600">La exportación incluye todos los resultados del padrón con los filtros y el orden elegidos.</p>
        <div className="flex flex-wrap gap-2">
          <button data-actv-command="secondary" disabled={exporting || !atletas.length} onClick={() => void exportDirectory('csv')} className="flex-1 md:flex-none">
            <Download className="w-4 h-4 mr-2 text-green-600" /> Exportar CSV
          </button>
          <button data-actv-command="secondary" disabled={exporting || !atletas.length} onClick={() => void exportDirectory('xls')} className="flex-1 md:flex-none">
            <FileSpreadsheet className="w-4 h-4 mr-2 text-indigo-600" /> Exportar Excel
          </button>
        </div>
        {exportStatus && <p role="status" className="text-sm text-slate-600">{exportStatus}</p>}
        {exportError && <p role="alert" className="actv-feedback" data-console-feedback="error">{exportError}</p>}
      </div>}

      {/* Registros del padrón */}
      <div className="bg-white rounded-3xl ring-1 ring-slate-200 overflow-hidden shadow-sm no-print">
        <div data-actv-record-region className="overflow-x-auto">
          <table data-athlete-directory data-actv-records role="table" aria-label="Padrón de atletas" className="w-full text-left text-sm ">
            <thead role="rowgroup">
              <tr role="row" className="bg-slate-50/50 border-b border-slate-100">
                <th role="columnheader" className="px-6 py-4 font-bold text-slate-400 uppercase text-[10px] tracking-widest">Atleta</th>

                <th role="columnheader" className="px-6 py-4 font-bold text-slate-400 uppercase text-[10px] tracking-widest">Contacto</th>
                <th role="columnheader" className="px-6 py-4 font-bold text-slate-400 uppercase text-[10px] tracking-widest">Club / Ciudad</th>
                <th role="columnheader" className="px-6 py-4 font-bold text-slate-400 uppercase text-[10px] tracking-widest">Talla</th>

                <th role="columnheader" className="px-6 py-4 font-bold text-slate-400 uppercase text-[10px] tracking-widest text-right">Acciones</th>
              </tr>
            </thead>
            <tbody role="rowgroup" className="divide-y divide-slate-50">
              {atletas.map((a) => (
                <tr role="row" key={a.id} data-expanded={expandedAthlete === a.id} className="hover:bg-slate-50/80 transition-colors group">
                  <td data-record-cell="title" role="cell" className="px-6 py-4">
                    {/* ✅ NOMBRE COMO BOTÓN PARA ABRIR HISTORIAL */}
                    <button data-actv-command="text"
                      title="Consultar historial del atleta" onClick={event => { event.currentTarget.focus({ preventScroll: true }); verHistorial(a.id, a); }}
                    >
                      {capitalizarNombres(a.nombre)} {capitalizarNombres(a.apellido)}
                    </button>
                    <p className="mt-1 text-xs text-slate-600">{[calcularEdadActual(a.fecha_nacimiento) !== null ? `${calcularEdadActual(a.fecha_nacimiento)} años` : null, a.genero].filter(Boolean).join(' · ')}</p>
                    <button type="button" data-directory-toggle data-actv-command="text"
                      aria-expanded={expandedAthlete === a.id} aria-label={'Detalles de ' + a.nombre + ' ' + a.apellido}
                      onClick={() => setExpandedAthlete(current => current === a.id ? null : a.id)}>
                      {expandedAthlete === a.id ? 'Ocultar' : 'Detalles'}
                    </button>
                  </td>
                  <td role="cell" className="px-6 py-4"><span data-record-label aria-hidden="true">Contacto</span>
                    {a.telefono?.startsWith('•') ? <span>{a.telefono}</span> : a.telefono ? <a href={`tel:${a.telefono.replace(/[^+\d]/g, '')}`} className="font-medium underline underline-offset-2">{a.telefono}</a> : <span>Sin teléfono</span>}
                    {a.email && <p className="mt-1 text-xs text-slate-600 break-all">{a.email}</p>}
                  </td>
                  <td role="cell" className="px-6 py-4"><span data-record-label aria-hidden="true">Club y ciudad</span>
                    <div className="flex items-center font-black text-slate-900"><Award className="w-3.5 h-3.5 mr-2 text-slate-900"/> {a.club}</div>
                    {a.ciudad && <div className="flex items-center text-[11px] text-slate-400 uppercase mt-1 font-bold"><MapPin className="w-3.5 h-3.5 mr-2 text-slate-300"/> {capitalizarNombres(a.ciudad)}</div>}
                  </td>
                  <td role="cell" className="px-6 py-4"><span data-record-label aria-hidden="true">Talla</span>
                    <span className="font-semibold tabular-nums">{a.talla_playera || '—'}</span>
                  </td>
                  <td data-record-cell="actions" role="cell" className="px-6 py-4 text-right">
                    <div className="flex justify-end gap-2">
                      {(manager || a.telefono_emergencia) && <button data-actv-command="text" aria-label="Editar atleta" onClick={event => { event.currentTarget.focus({ preventScroll: true }); abrirEdicion(a); }}>
                        <Edit className="w-4 h-4" /> Editar
                      </button>}
                      {manager && <button data-actv-command="danger" data-actv-icon title="Eliminar atleta" aria-label="Eliminar atleta" onClick={() => setDeleteAthlete({id: a.id, nombre: a.nombre})}>
                        <Trash2 className="w-4 h-4" />
                      </button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {atletas.length === 0 && (
          <div className="px-4 py-8 text-center">
            <Users className="w-12 h-12 text-slate-200 mx-auto mb-4" />
            <p className="text-slate-400 font-bold tracking-tight">No se encontraron atletas con esos criterios.</p>
          </div>
        )}
      </div>

      {/* ✅ MODAL: HISTORIAL DEL ATLETA */}
      {manager && deleteAthlete && <OperationsConfirm label="Eliminar atleta" description={`¿Eliminar el perfil de ${deleteAthlete.nombre}? Verifica que no tenga inscripciones asociadas antes de continuar.`} action="Eliminar atleta" onDismiss={() => setDeleteAthlete(null)} onConfirm={() => eliminarAtleta(deleteAthlete.id)} />}
      {isMounted && atletaHistorial && createPortal(
        <OperationsDialog label="Historial del atleta" icon={History} closeLabel="Cerrar historial" subtitle={capitalizarNombres(atletaHistorial.atleta.nombre) + " " + capitalizarNombres(atletaHistorial.atleta.apellido)} wide error={actionError} onDismiss={() => { cerrarHistorial(); setActionError(""); }}>
          <div className="min-w-0">

            <div className="mb-4 flex flex-wrap gap-x-6 gap-y-1 border-b border-slate-200 pb-4 text-sm">
              <span><strong>Teléfono</strong> {atletaHistorial.atleta.telefono || 'Sin dato'}</span>
              <span><strong>Talla</strong> {atletaHistorial.atleta.talla_playera || 'Sin dato'}</span>
              <span><strong>Club</strong> {atletaHistorial.atleta.club || 'Libre'}</span>
            </div>
            <p className="mb-3 text-sm text-slate-600">{!cargandoHistorial && !errorHistorial ? historialProcesado.length + ' inscripciones visibles en las carreras a las que tienes acceso.' : 'Historial de las carreras a las que tienes acceso.'}</p>
            {manager && repeatedEventGroups > 0 && <p className="mb-3 border border-[var(--actv-rule)] p-3 text-sm text-slate-700" role="status">
              Hay varios folios para este perfil en {repeatedEventGroups === 1 ? 'la misma ficha de carrera' : repeatedEventGroups + ' fichas de carrera'}. Revisa sus estados y recibos antes de hacer una corrección.
            </p>}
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

            <div className="space-y-3 flex-1 overflow-y-auto custom-scrollbar pr-1">
              {errorHistorial ? <p role="alert" className="actv-feedback">{errorHistorial}</p> : cargandoHistorial ? (
                 <p role="status" className="actv-feedback py-8 text-sm">Consultando historial…</p>
              ) : historialProcesado.length === 0 ? (
                 <div className="py-10 text-center text-slate-400 font-medium text-sm">No hay inscripciones de este atleta en las carreras a las que tienes acceso.</div>
              ) : (
                historialProcesado.map((insc) => (
                  <div key={insc.id} className="bg-slate-50 border border-slate-200 p-4 rounded-2xl flex flex-col hover:border-slate-300 transition-colors">
                    <div className="flex justify-between items-start mb-2">
                      <div>
                        <h4 className="font-bold text-slate-900 text-sm leading-tight pr-2">{insc.eventos?.nombre_carrera}</h4>
                        {manager && (historyEventCounts.get(insc.evento_id) ?? 0) > 1 && <p className="mt-1 text-xs font-semibold text-slate-600">Más de un folio en esta ficha de carrera</p>}
                      </div>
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
                ))
              )}
            </div>
          </div>
        </OperationsDialog>,
        document.body
      )}

      {/* ✅ POPUP IMPRESIÓN REPORTE (z-index 999999 para sobreponerse al historial) */}
      {ticketReciente && <SaleReceipt receipt={ticketReciente} onClose={() => setTicketReciente(null)} />}

      {/* MODAL DE EDICIÓN (ATLETA) */}
      {isMounted && editando && createPortal(
        <OperationsDialog label="Editar atleta" icon={Edit} closeLabel="Cerrar edición" subtitle="Modifica la información del perfil seleccionado." wide busy={guardando} error={actionError} onDismiss={() => { setEditando(null); setActionError(""); }}>
          <div className="min-w-0">

            <form onSubmit={guardarEdicion} className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="space-y-1.5">
                  <label htmlFor="edit-athlete-nombre" className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pl-1">Nombre(s) *</label>
                  <input data-actv-field type="text" name="nombre" id="edit-athlete-nombre" required value={formEdicion.nombre || ''} onChange={handleChangeEdicion} className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-2xl text-slate-900 focus:border-slate-400 text-sm font-bold" />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="edit-athlete-apellido" className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pl-1">Apellido(s) *</label>
                  <input data-actv-field type="text" name="apellido" id="edit-athlete-apellido" required value={formEdicion.apellido || ''} onChange={handleChangeEdicion} className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-2xl text-slate-900 focus:border-slate-400 text-sm font-bold" />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="edit-athlete-fecha_nacimiento" className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pl-1 flex items-center"><Calendar className="w-3.5 h-3.5 mr-1.5"/> Fecha Nacimiento</label>
                  <input data-actv-field type="date" name="fecha_nacimiento" id="edit-athlete-fecha_nacimiento" required value={formEdicion.fecha_nacimiento || ''} onChange={handleChangeEdicion} className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-2xl text-slate-900 focus:border-slate-400 text-sm font-medium" />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="edit-athlete-genero" className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pl-1">Género</label>
                  <div className="relative">
                    <select data-actv-field name="genero" id="edit-athlete-genero" required value={formEdicion.genero || 'Hombre'} onChange={handleChangeEdicion} className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-2xl text-slate-900 font-bold appearance-none cursor-pointer focus:border-slate-400">
                      <option value="Hombre">Hombre</option>
                      <option value="Mujer">Mujer</option>
                    </select>
                    <ChevronDown className="absolute right-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="edit-athlete-club" className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pl-1 flex items-center"><Award className="w-3.5 h-3.5 mr-1.5"/> Club / Equipo</label>
                  <div className="relative">
                    <select data-actv-field name="club" id="edit-athlete-club" required value={formEdicion.club || 'Libre'} onChange={handleChangeEdicion} className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-2xl text-slate-900 font-bold appearance-none cursor-pointer focus:border-slate-400">
                      <option value="Libre">Libre</option>
                      {formEdicion.club && formEdicion.club !== "Libre" && !clubesOrdenados.some(c => c.nombre === formEdicion.club) && <option value={formEdicion.club}>{formEdicion.club}</option>}
                      {clubesOrdenados.map((c) => (
                        <option key={c.id} value={c.nombre}>{c.nombre}</option>
                      ))}
                    </select>
                    <ChevronDown className="absolute right-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="edit-athlete-talla_playera" className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pl-1">Talla Playera</label>
                  <div className="relative">
                    <select data-actv-field name="talla_playera" id="edit-athlete-talla_playera" required value={formEdicion.talla_playera || ''} onChange={handleChangeEdicion} className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-2xl text-slate-900 font-bold appearance-none cursor-pointer focus:border-slate-400">
                      <option value="" disabled>Talla...</option>
                      <option value="XS">XS</option><option value="S">S</option><option value="M">M</option><option value="L">L</option><option value="XL">XL</option><option value="XXL">XXL</option>
                    </select>
                    <ChevronDown className="absolute right-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="edit-athlete-telefono" className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pl-1 flex items-center"><Phone className="w-3.5 h-3.5 mr-1.5"/> Tel. Celular</label>
                  <input data-actv-field type="tel" name="telefono" id="edit-athlete-telefono" required value={formEdicion.telefono || ''} onChange={handleChangeEdicion} className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-2xl text-slate-900 focus:border-slate-400 text-sm font-medium" />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="edit-athlete-telefono_emergencia" className="text-[10px] font-bold text-red-400 uppercase tracking-wider pl-1 flex items-center"><Phone className="w-3.5 h-3.5 mr-1.5"/> Tel. Emergencia</label>
                  <input data-actv-field type="tel" name="telefono_emergencia" id="edit-athlete-telefono_emergencia" required value={formEdicion.telefono_emergencia || ''} onChange={handleChangeEdicion} className="w-full bg-red-50/30 border border-red-100 p-3.5 rounded-2xl text-slate-900 focus:border-red-400 text-sm font-medium" />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="edit-athlete-ciudad" className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pl-1 flex items-center"><MapPin className="w-3.5 h-3.5 mr-1.5"/> Ciudad</label>
                  <input data-actv-field type="text" name="ciudad" id="edit-athlete-ciudad" required value={formEdicion.ciudad || ''} onChange={handleChangeEdicion} className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-2xl text-slate-900 focus:border-slate-400 text-sm font-medium" />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="edit-athlete-email" className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pl-1 flex items-center"><Mail className="w-3.5 h-3.5 mr-1.5"/> Email</label>
                  <input data-actv-field type="email" name="email" id="edit-athlete-email" value={formEdicion.email || ''} onChange={handleChangeEdicion} className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-2xl text-slate-900 focus:border-slate-400 text-sm font-medium" />
                </div>
              </div>

              <details data-console-disclosure>
                <summary data-actv-disclosure><Timer size={19} aria-hidden="true" /> Récords personales (opcional)</summary>
                <div data-console-disclosure-body>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <input data-actv-field type="text" name="pr_5k" aria-label="Récord personal 5K" placeholder="5K" value={formEdicion.pr_5k || ''} onChange={handleChangeEdicion} className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-xs focus:border-slate-400 text-slate-900 font-mono shadow-sm" />
                  <input data-actv-field type="text" name="pr_10k" aria-label="Récord personal 10K" placeholder="10K" value={formEdicion.pr_10k || ''} onChange={handleChangeEdicion} className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-xs focus:border-slate-400 text-slate-900 font-mono shadow-sm" />
                  <input data-actv-field type="text" name="pr_21k" aria-label="Récord personal 21K" placeholder="21K" value={formEdicion.pr_21k || ''} onChange={handleChangeEdicion} className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-xs focus:border-slate-400 text-slate-900 font-mono shadow-sm" />
                  <input data-actv-field type="text" name="pr_42k" aria-label="Récord personal 42K" placeholder="42K" value={formEdicion.pr_42k || ''} onChange={handleChangeEdicion} className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-xs focus:border-slate-400 text-slate-900 font-mono shadow-sm" />
                </div>
                </div>
              </details>

              <div data-console-dialog-actions>
                <button data-actv-command="text" type="button" onClick={() => setEditando(null)} className="flex-1">Cancelar</button>
                <button data-actv-command="primary" type="submit" disabled={guardando} className="flex-[2]">
                  {guardando ? 'Guardando cambios...' : 'Guardar Cambios'}
                </button>
              </div>
            </form>
          </div>
        </OperationsDialog>,
        document.body
      )}
    </section>
  );
}
