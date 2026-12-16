'use client';


import { useClientReady } from '../lib/use-client-ready';
import type { Athlete, Registration, StaffScreenProps } from '../lib/legacy-types';
import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useOperationsHistory } from '../lib/use-operations-history';
import OperationsDialog from './OperationsDialog';
import { supabase } from '../lib/supabase';
import SaleReceipt from './SaleReceipt';
import { loadSaleReceipt, type SaleReceipt as SaleReceiptData } from '../lib/sale-receipt';
import { describePago, puedeReimprimir } from '../lib/eligibilidadFolio';
import { Download, Users, Edit, Trash2, ArrowUpDown, X, Mail, Phone, MapPin, Award, Calendar, Timer, FileSpreadsheet, UserCircle, ChevronDown, History, Printer } from 'lucide-react';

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
  if (!fechaNacimiento) return null;
  const hoy = new Date();
  const nac = new Date(fechaNacimiento);
  if (!Number.isFinite(nac.getTime())) return null;
  let edad = hoy.getFullYear() - nac.getFullYear();
  const m = hoy.getMonth() - nac.getMonth();
  if (m < 0 || (m === 0 && hoy.getDate() < nac.getDate())) edad--;
  return edad;
};



export default function TabListaAtletas({ atletas, clubes, recargarDatos }: Pick<StaffScreenProps, 'atletas' | 'clubes' | 'recargarDatos'>) {
  const isMounted = useClientReady();

  const [filtroClub, setFiltroClub] = useState('');
  const [orden, setOrden] = useState('nombre_asc');

  // ✅ ESTADOS PARA EL HISTORIAL Y TICKETS
  const { history: atletaHistorial, loading: cargandoHistorial, error: errorHistorial, open: abrirHistorial, close: cerrarHistorial } = useOperationsHistory();
  const [ordenHistorial, setOrdenHistorial] = useState('reciente');
  const [ticketReciente, setTicketReciente] = useState<SaleReceiptData | null>(null);


  const [editando, setEditando] = useState<Athlete | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [formEdicion, setFormEdicion] = useState<Partial<Athlete>>({});

  const filtrados = atletas.filter(atleta => !filtroClub || atleta.club === filtroClub);
  filtrados.sort((a, b) => {
    if (orden === 'nombre_asc') return (a.nombre).localeCompare(b.nombre);
    if (orden === 'nombre_desc') return (b.nombre).localeCompare(a.nombre);
    if (orden === 'recientes') return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    return 0;
  });


  // =======================================================
  // ✅ LOGICA PARA CARGAR EL HISTORIAL BAJO DEMANDA
  // =======================================================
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
  // ✅ LOGICA PARA REIMPRIMIR TICKETS
  // =======================================================
  const reimprimirTicket = async (inscripcion: Registration) => {
    try {
      setTicketReciente(await loadSaleReceipt({ p_registration_id: inscripcion.id }));
    } catch (error) { alert(error instanceof Error ? error.message : 'Recibo no disponible.'); }
  };



  const exportarCSV = () => {
    const cabeceras = ['Nombre', 'Apellido', 'Edad', 'Genero', 'Club', 'Ciudad', 'Telefono', 'Email', 'Talla', 'PR 5K', 'PR 10K', 'PR 21K', 'PR 42K'];
    const filas = filtrados.map((a) => [
      capitalizarNombres(a.nombre), capitalizarNombres(a.apellido), calcularEdadActual(a.fecha_nacimiento), a.genero, a.club, a.ciudad, a.telefono, a.email, a.talla_playera, a.pr_5k, a.pr_10k, a.pr_21k, a.pr_42k
    ]);
    const csvContent = [cabeceras.join(','), ...filas.map((r) => r.map((f) => `"${String(f ?? '')}"`).join(','))].join('\n');
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Padron_Atletas_ACTV.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const exportarXLSX = () => {
    let tablaHTML = '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8" /></head><body><table>';

    tablaHTML += '<tr><th>Nombre</th><th>Apellido</th><th>Edad</th><th>Género</th><th>Club</th><th>Ciudad</th><th>Teléfono</th><th>Email</th><th>Talla</th><th>PR 5K</th><th>PR 10K</th><th>PR 21K</th><th>PR 42K</th></tr>';

    filtrados.forEach((a) => {
      tablaHTML += `<tr>
        <td>${capitalizarNombres(a.nombre) || ''}</td>
        <td>${capitalizarNombres(a.apellido) || ''}</td>
        <td>${calcularEdadActual(a.fecha_nacimiento)}</td>
        <td>${a.genero || ''}</td>
        <td>${a.club || 'Libre'}</td>
        <td>${a.ciudad || ''}</td>
        <td>${a.telefono || ''}</td>
        <td>${a.email || ''}</td>
        <td>${a.talla_playera || ''}</td>
        <td>${a.pr_5k || ''}</td>
        <td>${a.pr_10k || ''}</td>
        <td>${a.pr_21k || ''}</td>
        <td>${a.pr_42k || ''}</td>
      </tr>`;
    });

    tablaHTML += '</table></body></html>';

    const blob = new Blob([tablaHTML], { type: 'application/vnd.ms-excel;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.setAttribute('download', `Padron_Atletas_ACTV_${new Date().getTime()}.xls`);
    document.body.appendChild(link); link.click(); document.body.removeChild(link);
  };

  const eliminarAtleta = async (id: string, nombre: string) => {
    if (window.confirm(`¿Eliminar permanentemente a ${nombre}? Se borrará su historial de récords.`)) {
      const { error } = await supabase.from('atletas').delete().eq('id', id);
      if (!error) recargarDatos();
    }
  };

  const abrirEdicion = (atleta: Athlete) => {
    setEditando(atleta);
    setFormEdicion({ ...atleta });
  };

  const handleChangeEdicion = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setFormEdicion({ ...formEdicion, [e.target.name]: e.target.value });
  };

  const guardarEdicion = async (e: React.FormEvent) => {
    e.preventDefault();
    setGuardando(true);
    const datosParaEnviar: { [K in keyof Athlete]?: Athlete[K] | null } = { ...formEdicion };

    delete datosParaEnviar.perfiles;

    if (!datosParaEnviar.email || datosParaEnviar.email.trim() === '') datosParaEnviar.email = null;
    if (!datosParaEnviar.pr_5k || datosParaEnviar.pr_5k.trim() === '') datosParaEnviar.pr_5k = null;
    if (!datosParaEnviar.pr_10k || datosParaEnviar.pr_10k.trim() === '') datosParaEnviar.pr_10k = null;
    if (!datosParaEnviar.pr_21k || datosParaEnviar.pr_21k.trim() === '') datosParaEnviar.pr_21k = null;
    if (!datosParaEnviar.pr_42k || datosParaEnviar.pr_42k.trim() === '') datosParaEnviar.pr_42k = null;

    const { error } = await supabase.from('atletas').update(datosParaEnviar).eq('id', formEdicion.id);
    if (error) alert("Error al actualizar: " + error.message);
    else { setEditando(null); if (recargarDatos) recargarDatos(); }
    setGuardando(false);
  };

  const clubesOrdenados = [...(clubes || [])].sort((a, b) => {
    const nombreA = String(a?.nombre || '').trim();
    const nombreB = String(b?.nombre || '').trim();
    return nombreA.localeCompare(nombreB, 'es', { numeric: true, sensitivity: 'base' });
  });

  return (
    <section className="animate-in fade-in slide-in-from-bottom-2 duration-500 space-y-8">

      {/* ESTILOS DE IMPRESIÓN */}


      <details data-actv-task className="no-print">
        <summary data-actv-disclosure>Orden, club y exportación <ChevronDown size={16} data-actv-chevron aria-hidden="true" /></summary>
        <div className="space-y-3">
          <p className="text-sm text-slate-600">Estas opciones aplican a los atletas de la página actual.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="relative">
              <Award className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
              <select data-actv-field aria-label="Filtrar por club"
                className="w-full bg-slate-50 border border-slate-200 p-3 pl-11 rounded-xl text-sm text-slate-900 font-bold appearance-none cursor-pointer focus:border-slate-400"
                value={filtroClub}
                onChange={(e) => setFiltroClub(e.target.value)}
              >
                <option value="">Todos los Clubes</option>
                <option value="Libre">Libre</option>
                {clubesOrdenados.map((c) => <option key={c.id} value={c.nombre}>{c.nombre}</option>)}
              </select>
              <ChevronDown className="absolute right-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
            </div>

            <div className="relative">
              <ArrowUpDown className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
              <select data-actv-field aria-label="Ordenar atletas"
                className="w-full bg-slate-50 border border-slate-200 p-3 pl-11 rounded-xl text-sm text-slate-900 font-bold appearance-none cursor-pointer focus:border-slate-400"
                value={orden}
                onChange={(e) => setOrden(e.target.value)}
              >
                <option value="nombre_asc">Nombre (A - Z)</option>
                <option value="nombre_desc">Nombre (Z - A)</option>
                <option value="recientes">Registro más reciente</option>
              </select>
              <ChevronDown className="absolute right-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button data-actv-command="secondary" onClick={exportarCSV} className="flex-1 md:flex-none">
              <Download className="w-4 h-4 mr-2 text-green-600" /> Exportar CSV
            </button>
            <button data-actv-command="secondary" onClick={exportarXLSX} className="flex-1 md:flex-none">
              <FileSpreadsheet className="w-4 h-4 mr-2 text-indigo-600" /> Exportar Excel
            </button>
          </div>
        </div>
      </details>

      {/* Registros del padrón */}
      <div className="bg-white rounded-3xl ring-1 ring-slate-200 overflow-hidden shadow-sm no-print">
        <div data-actv-record-region className="overflow-x-auto">
          <table data-actv-records role="table" aria-label="Padrón de atletas" className="w-full text-left text-sm ">
            <thead role="rowgroup">
              <tr role="row" className="bg-slate-50/50 border-b border-slate-100">
                <th role="columnheader" className="px-6 py-4 font-bold text-slate-400 uppercase text-[10px] tracking-widest">Atleta</th>
                <th role="columnheader" className="px-6 py-4 font-bold text-slate-400 uppercase text-[10px] tracking-widest">Perfil</th>
                <th role="columnheader" className="px-6 py-4 font-bold text-slate-400 uppercase text-[10px] tracking-widest">Contacto</th>
                <th role="columnheader" className="px-6 py-4 font-bold text-slate-400 uppercase text-[10px] tracking-widest">Club / Ciudad</th>
                <th role="columnheader" className="px-6 py-4 font-bold text-slate-400 uppercase text-[10px] tracking-widest">Récords</th>
                <th role="columnheader" className="px-6 py-4 font-bold text-slate-400 uppercase text-[10px] tracking-widest">Registrado por</th>
                <th role="columnheader" className="px-6 py-4 font-bold text-slate-400 uppercase text-[10px] tracking-widest text-right">Acciones</th>
              </tr>
            </thead>
            <tbody role="rowgroup" className="divide-y divide-slate-50">
              {filtrados.map((a) => (
                <tr role="row" key={a.id} className="hover:bg-slate-50/80 transition-colors group">
                  <td data-record-cell="title" role="cell" className="px-6 py-4">
                    {/* ✅ NOMBRE COMO BOTÓN PARA ABRIR HISTORIAL */}
                    <button data-actv-command="text"
                      onClick={event => { event.currentTarget.focus({ preventScroll: true }); verHistorial(a.id, a); }}
                    >
                      {capitalizarNombres(a.nombre)} {capitalizarNombres(a.apellido)}
                    </button>
                    <p className="text-[10px] font-medium text-slate-400 mt-0.5">ID: {a.id.toString().slice(-6).toUpperCase()}</p>
                  </td>
                  <td role="cell" className="px-6 py-4"><span data-record-label aria-hidden="true">Perfil</span>
                    <p className="font-bold text-slate-700">{calcularEdadActual(a.fecha_nacimiento) === null ? 'Edad sin registrar' : calcularEdadActual(a.fecha_nacimiento) + ' años'}</p>
                    <p className="text-[10px] font-black text-slate-400 uppercase mt-0.5 bg-slate-100 w-fit px-1.5 rounded">{a.genero}</p>
                  </td>
                  <td role="cell" className="px-6 py-4"><span data-record-label aria-hidden="true">Contacto</span>
                    <div className="flex items-center text-slate-600 font-medium"><Phone className="w-3.5 h-3.5 mr-2 text-slate-400"/> {a.telefono}</div>
                    <div className="flex items-center text-[11px] text-slate-400 lowercase mt-1"><Mail className="w-3.5 h-3.5 mr-2 text-slate-300"/> {a.email || 'sin correo'}</div>
                  </td>
                  <td role="cell" className="px-6 py-4"><span data-record-label aria-hidden="true">Club y ciudad</span>
                    <div className="flex items-center font-black text-slate-900"><Award className="w-3.5 h-3.5 mr-2 text-slate-900"/> {a.club}</div>
                    {a.ciudad && <div className="flex items-center text-[11px] text-slate-400 uppercase mt-1 font-bold"><MapPin className="w-3.5 h-3.5 mr-2 text-slate-300"/> {capitalizarNombres(a.ciudad)}</div>}
                  </td>
                  <td role="cell" className="px-6 py-4"><span data-record-label aria-hidden="true">Récords</span>
                    <div className="flex flex-col gap-1">
                      {a.pr_5k && <span className="text-[9px] font-black bg-slate-100 text-slate-600 px-2 py-0.5 rounded-md border border-slate-200">5K: {a.pr_5k}</span>}
                      {a.pr_10k && <span className="text-[9px] font-black bg-slate-100 text-slate-600 px-2 py-0.5 rounded-md border border-slate-200">10K: {a.pr_10k}</span>}
                      {!a.pr_5k && !a.pr_10k && <span>Sin marcas registradas</span>}
                    </div>
                  </td>
                  <td role="cell" className="px-6 py-4"><span data-record-label aria-hidden="true">Registrado por</span>
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-full bg-slate-100 flex items-center justify-center shrink-0">
                        <UserCircle className="w-5 h-5 text-slate-400" />
                      </div>
                      <div>
                        <p className="text-xs font-bold text-slate-700 leading-none">{a.perfiles?.nombre_completo || 'Sistema / Web'}</p>
                        <p className="text-[9px] text-slate-400 font-medium mt-1">{a.created_at && Number.isFinite(Date.parse(a.created_at)) ? new Date(a.created_at).toLocaleDateString('es-MX') : 'Fecha sin registrar'}</p>
                      </div>
                    </div>
                  </td>
                  <td data-record-cell="actions" role="cell" className="px-6 py-4 text-right">
                    <div className="flex justify-end gap-2">
                      <button data-actv-command="icon" aria-label="Editar atleta" onClick={event => { event.currentTarget.focus({ preventScroll: true }); abrirEdicion(a); }}>
                        <Edit className="w-4 h-4" />
                      </button>
                      <button data-actv-command="danger" data-actv-icon aria-label="Eliminar atleta" onClick={() => eliminarAtleta(a.id, a.nombre)}>
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {filtrados.length === 0 && (
          <div className="px-4 py-8 text-center">
            <Users className="w-12 h-12 text-slate-200 mx-auto mb-4" />
            <p className="text-slate-400 font-bold tracking-tight">No se encontraron atletas con esos criterios.</p>
          </div>
        )}
      </div>

      {/* ✅ MODAL: HISTORIAL DEL ATLETA */}
      {isMounted && atletaHistorial && createPortal(
        <OperationsDialog label="Historial del atleta" wide onDismiss={cerrarHistorial}>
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

            <div className="space-y-3 flex-1 overflow-y-auto custom-scrollbar pr-1">
              {errorHistorial ? <p role="alert" className="actv-feedback">{errorHistorial}</p> : cargandoHistorial ? (
                 <p role="status" className="actv-feedback py-8 text-sm">Consultando historial…</p>
              ) : historialProcesado.length === 0 ? (
                 <div className="py-10 text-center text-slate-400 font-medium text-sm">Este atleta aún no tiene carreras registradas.</div>
              ) : (
                historialProcesado.map((insc) => (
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
        <OperationsDialog label="Editar atleta" wide busy={guardando} onDismiss={() => setEditando(null)}>
          <div className="min-w-0">
            <button data-actv-command="icon" aria-label="Cerrar edición" type="button" disabled={guardando} onClick={() => setEditando(null)} className="absolute top-6 right-6"><X size={20}/></button>

            <div className="mb-8">
              <div className="bg-slate-100 w-12 h-12 rounded-2xl flex items-center justify-center mb-4">
                <Edit className="w-6 h-6 text-slate-900"/>
              </div>
              <h3 className="text-2xl font-black text-slate-900 tracking-tight leading-none">Editar Atleta</h3>
              <p className="text-sm font-medium text-slate-400 mt-2">Modifica la información del perfil seleccionado.</p>
            </div>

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

              <div className="bg-slate-50 rounded-[24px] p-6 border border-slate-200/60 mt-4">
                <h4 className="text-[10px] font-bold text-slate-500 mb-4 uppercase tracking-widest flex items-center"><Timer className="w-3.5 h-3.5 mr-2"/> Récords Personales (Opcional)</h4>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <input data-actv-field type="text" name="pr_5k" aria-label="Récord personal 5K" placeholder="5K" value={formEdicion.pr_5k || ''} onChange={handleChangeEdicion} className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-xs focus:border-slate-400 text-slate-900 font-mono shadow-sm" />
                  <input data-actv-field type="text" name="pr_10k" aria-label="Récord personal 10K" placeholder="10K" value={formEdicion.pr_10k || ''} onChange={handleChangeEdicion} className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-xs focus:border-slate-400 text-slate-900 font-mono shadow-sm" />
                  <input data-actv-field type="text" name="pr_21k" aria-label="Récord personal 21K" placeholder="21K" value={formEdicion.pr_21k || ''} onChange={handleChangeEdicion} className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-xs focus:border-slate-400 text-slate-900 font-mono shadow-sm" />
                  <input data-actv-field type="text" name="pr_42k" aria-label="Récord personal 42K" placeholder="42K" value={formEdicion.pr_42k || ''} onChange={handleChangeEdicion} className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-xs focus:border-slate-400 text-slate-900 font-mono shadow-sm" />
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-3 pt-6">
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
