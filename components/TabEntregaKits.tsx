'use client';


import { useClientReady } from '../lib/use-client-ready';
import type { Registration, StaffScreenProps } from '../lib/legacy-types';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from '../lib/supabase';
import { handoverKit, recoverKitHandover, evidenceBlob, evidenceReference } from '../lib/kit-evidence';
import { Search, Package, CheckCircle, X, Camera, Upload, PackageCheck, Eye, ChevronLeft, ChevronRight, Download, FileCode2, ChevronDown, Calendar } from 'lucide-react';

// ==========================================
// COMPRESOR NATIVO DE IMÁGENES
// ==========================================
const comprimirImagen = (file: File): Promise<File> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la foto.'));
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target?.result as string;
      img.onerror = () => reject(new Error('El archivo no es una imagen válida.'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const MAX_WIDTH = 800; // Resolución ideal y ligera
        let newWidth = img.width;
        let newHeight = img.height;

        if (img.width > MAX_WIDTH) {
          const scaleSize = MAX_WIDTH / img.width;
          newWidth = MAX_WIDTH;
          newHeight = img.height * scaleSize;
        }

        canvas.width = newWidth;
        canvas.height = newHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) { reject(new Error('No se pudo preparar la imagen.')); return; }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        canvas.toBlob((blob) => {
          if (blob) {
            // Lo convertimos a un JPG ligero al 70% de calidad
            const newFile = new File([blob], file.name.replace(/\.[^/.]+$/, "") + ".jpg", { type: 'image/jpeg' });
            resolve(newFile);
          } else {
            reject(new Error("Error al comprimir la imagen"));
          }
        }, 'image/jpeg', 0.7);
      };
    };
  });
};

type KitProps = Pick<StaffScreenProps, 'eventos' | 'userRole' | 'userId'> & { eventId?: string };
export default function TabEntregaKits(props: KitProps) {
  const [chosenEvent, setChosenEvent] = useState('');
  const selectedEvent = props.eventId || chosenEvent || props.eventos[0]?.id || '';
  return <KitEventBody key={selectedEvent} {...props} selectedEvent={selectedEvent} onSelectEvent={setChosenEvent} />;
}
function KitEventBody({ eventos, userRole, eventId, selectedEvent, onSelectEvent }: KitProps & { selectedEvent: string; onSelectEvent: (id: string) => void }) {
  const isMounted = useClientReady();

  const [inscripciones, setInscripciones] = useState<Registration[]>([]);
  const [busqueda, setBusqueda] = useState('');
  const [cargando, setCargando] = useState(true);
  const [totalRegistros, setTotalRegistros] = useState(0);
  const [loadError, setLoadError] = useState('');
  const loadGeneration = React.useRef(0);

  const [vistaActual, setVistaActual] = useState<'pendientes' | 'entregados'>('pendientes');

  const [paginaActual, setPaginaActual] = useState(1);
  const itemsPorPagina = 25;


  const [modalEntrega, setModalEntrega] = useState<Registration | null>(null);
  const [fotoArchivo, setFotoArchivo] = useState<File | null>(null);
  const [fotoPreview, setFotoPreview] = useState<string | null>(null);
  const [procesando, setProcesando] = useState(false);
  const [deliveryError, setDeliveryError] = useState('');
  const [deliveryNotice, setDeliveryNotice] = useState('');
  const deliveryDialog = useRef<HTMLDialogElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const kitSearch = useRef<HTMLInputElement>(null);
  const restoreSearch = useRef(false);

  const [modalEvidencia, setModalEvidencia] = useState<string | null>(null);

  type CleanupStatus = { policy: { approved_days: number | null }; queue: { evidence_id: string; state: string; attempts: number; last_error: string | null }[]; unmapped_legacy: number };
  const [cleanup, setCleanup] = useState<CleanupStatus | null>(null);
  const [retentionDays, setRetentionDays] = useState('');
  const [policyBusy, setPolicyBusy] = useState(false);
  const isManager = userRole === 'Administrador';
  useEffect(() => () => { if (fotoPreview) URL.revokeObjectURL(fotoPreview); }, [fotoPreview]);
  useEffect(() => () => { if (modalEvidencia) URL.revokeObjectURL(modalEvidencia); }, [modalEvidencia]);
  useEffect(() => {
    if (modalEntrega && deliveryDialog.current && !deliveryDialog.current.open) deliveryDialog.current.showModal();
  }, [modalEntrega]);
  const loadCleanup = useCallback(async () => {
    if (!isManager) return;
    const { data, error } = await supabase.rpc('actv_evidence_cleanup_status');
    if (!error) setCleanup(data as CleanupStatus);
  }, [isManager]);
  useEffect(() => {
    if (!isManager) return;
    const abort = new AbortController();
    void supabase.rpc('actv_evidence_cleanup_status').abortSignal(abort.signal).then(({ data, error }) => {
      if (!abort.signal.aborted && !error) setCleanup(data as CleanupStatus);
    });
    return () => abort.abort();
  }, [isManager]);
  const saveRetention = async (days: number | null) => {
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650)) return alert('Indica entre 1 y 3650 días.');
    setPolicyBusy(true);
    const { error } = await supabase.rpc('actv_evidence_policy', { p_days: days });
    setPolicyBusy(false);
    if (error) alert(error.message); else await loadCleanup();
  };
  const abrirEvidencia = async (registration: string) => {
    try { setModalEvidencia(await evidenceBlob(registration)); }
    catch (error) { alert(error instanceof Error ? error.message : 'Evidencia no disponible.'); }
  };
  const cambiarRetencion = async (registration: string) => {
    try {
      const evidence = await evidenceReference(registration);
      const { error } = await supabase.rpc('actv_evidence_hold', { p_evidence: evidence.id, p_hold: !evidence.legal_hold });
      if (error) throw error;
      alert(evidence.legal_hold ? 'Retención legal retirada.' : 'Retención legal activada: esta foto no se elimina.');
      await loadCleanup();
    } catch (error) { alert(error instanceof Error ? error.message : 'No se pudo cambiar la retención.'); }
  };

  const cargarDatos = useCallback(async () => {
    const generation = ++loadGeneration.current;
    setCargando(true); setLoadError('');
    if (!selectedEvent) { setInscripciones([]); setTotalRegistros(0); setCargando(false); return; }
    const { data, error } = await supabase.rpc('actv_operations_roster', {
      p_event_id: selectedEvent, p_query: busqueda.trim(), p_offset: (paginaActual - 1) * itemsPorPagina,
      p_limit: itemsPorPagina, p_filter: vistaActual === 'pendientes' ? 'pending' : 'delivered',
    });
    if (generation !== loadGeneration.current) return;
    if (error || !data?.can_sell) { setInscripciones([]); setTotalRegistros(0); setLoadError(error?.message || 'Sin acceso actual a la entrega de kits.'); }
    else { setInscripciones(data.rows as Registration[]); setTotalRegistros(data.total); }
    setCargando(false);
  }, [selectedEvent, busqueda, paginaActual, vistaActual]);
  useEffect(() => {
    const timer = setTimeout(() => { void cargarDatos(); }, 180);
    return () => { clearTimeout(timer); loadGeneration.current++; };
  }, [cargarDatos]);

  const handleCapturaFoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setFotoArchivo(file);
      setFotoPreview(URL.createObjectURL(file));
      setDeliveryError('');
    }
  };

  const confirmarEntrega = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalEntrega || procesando) return;
    if (modalEntrega.entry_allowed !== true) {
      setDeliveryError('El acceso de este folio no está vigente. Revisa su estado antes de entregar el kit.');
      return;
    }
    setDeliveryError('');
    setProcesando(true);

    try {
      const recovered = await recoverKitHandover(modalEntrega.id);
      if (!recovered) {
        if (!fotoArchivo) {
          setDeliveryError('No encontramos una entrega pendiente. Toma una foto para registrar esta entrega.');
          return;
        }
        const fotoOptimizada = await comprimirImagen(fotoArchivo);
        await handoverKit(modalEntrega.id, fotoOptimizada);
      }
      setDeliveryNotice('Entrega confirmada · Folio ' + modalEntrega.folio_asignado);
      restoreSearch.current = true;
      deliveryDialog.current?.close();
      await cargarDatos();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setDeliveryError('No se pudo confirmar la entrega. ' + message);
    } finally {
      setProcesando(false);
    }
  };

  const cerrarModal = () => {
    setModalEntrega(null);
    setFotoArchivo(null);
    setFotoPreview(null);
    setDeliveryError('');
    if (restoreSearch.current) {
      restoreSearch.current = false;
      kitSearch.current?.focus();
    }
  };

  const filtradosGlobales = inscripciones;
  const totalPaginas = Math.max(1, Math.ceil(totalRegistros / itemsPorPagina));
  const indexUltimoItem = paginaActual * itemsPorPagina;
  const indexPrimerItem = indexUltimoItem - itemsPorPagina;
  const filtradosPaginados = inscripciones;
  const eventosDropdown = eventos;
  const exportRows = async () => {
    const rows: Registration[] = [];
    let expected = -1;
    for (let offset = 0; offset < 20000; offset += 100) {
      const { data, error } = await supabase.rpc('actv_operations_roster', {
        p_event_id: selectedEvent, p_query: busqueda.trim(), p_offset: offset, p_limit: 100,
        p_filter: vistaActual === 'pendientes' ? 'pending' : 'delivered',
      });
      if (error || !data?.can_sell) throw new Error(error?.message || 'No se autorizó la exportación.');
      if (expected !== -1 && expected !== data.total) throw new Error('La lista cambió durante la exportación. Actualiza y reintenta.');
      expected = data.total; rows.push(...data.rows);
      if (rows.length >= expected) return rows;
      if (!data.rows.length) break;
    }
    throw new Error('No se obtuvo la lista completa. Acota la búsqueda antes de exportar.');
  };

  const exportarCSV = async () => {
    try {
    const exportados = await exportRows();
    const cabeceras = ['Folio', 'Corredor', 'Evento', 'Talla', 'Paquete', 'Estado', 'Evidencia privada'];
    const filas = exportados.map(i => [
      i.folio_asignado,
      `${i.atletas?.nombre || ''} ${i.atletas?.apellido || ''}`,
      i.eventos?.nombre_carrera || '',
      i.atletas?.talla_playera || '',
      i.paquete_comprado || '',
      i.kit_entregado ? 'Entregado' : 'Pendiente',
      i.foto_evidencia ? 'Disponible con acceso autorizado' : 'Sin Evidencia'
    ]);
    const csvContent = [cabeceras.join(','), ...filas.map(r => r.map(f => `"${String(f ?? '').replaceAll('"', '""')}"`).join(','))].join('\n');
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.setAttribute('download', `Reporte_Entregas_ACTV.csv`);
    document.body.appendChild(link); link.click(); document.body.removeChild(link); URL.revokeObjectURL(url);
    } catch (error) { alert(error instanceof Error ? error.message : 'No se completó la exportación.'); }
  };

  const exportarXML = async () => {
    try {
    const exportados = await exportRows();
    const escapeXML = (value: unknown) => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
    let xml = '<?xml version="1.0" encoding="UTF-8"?>\n<reporte_entregas>\n';
    exportados.forEach(i => {
      xml += `  <registro>\n`;
      xml += `    <folio>${escapeXML(i.folio_asignado)}</folio>\n`;
      xml += `    <corredor>${escapeXML(i.atletas?.nombre || '')} ${escapeXML(i.atletas?.apellido || '')}</corredor>\n`;
      xml += `    <evento>${escapeXML(i.eventos?.nombre_carrera || '')}</evento>\n`;
      xml += `    <talla>${escapeXML(i.atletas?.talla_playera || '')}</talla>\n`;
      xml += `    <paquete>${escapeXML(i.paquete_comprado || '')}</paquete>\n`;
      xml += `    <estado>${i.kit_entregado ? 'Entregado' : 'Pendiente'}</estado>\n`;
      xml += `    <evidencia>${i.foto_evidencia ? 'Disponible con acceso autorizado' : 'Sin Evidencia'}</evidencia>\n`;
      xml += `  </registro>\n`;
    });
    xml += '</reporte_entregas>';
    const blob = new Blob([xml], { type: 'text/xml;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.setAttribute('download', `Reporte_Entregas_ACTV.xml`);
    document.body.appendChild(link); link.click(); document.body.removeChild(link); URL.revokeObjectURL(url);
    } catch (error) { alert(error instanceof Error ? error.message : 'No se completó la exportación.'); }
  };

  return (
    <section className="animate-in fade-in slide-in-from-bottom-2 duration-500 space-y-8">

      {/* CABECERA */}
      <div className="bg-white p-6 md:p-8 rounded-3xl shadow-sm ring-1 ring-slate-200">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-slate-100 pb-6">
          <div>
            <h2 className="text-xl font-black text-slate-900 flex items-center tracking-tight">
              <PackageCheck className="mr-2.5 text-orange-500 w-6 h-6" /> Logística de Kits
            </h2>
            <p className="text-sm text-slate-600 mt-1">Busca el folio, verifica el kit y registra la entrega con una foto.</p>
          </div>
          <button onClick={cargarDatos} className="text-xs font-bold text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 px-4 py-2.5 rounded-xl transition-all shadow-sm active:scale-95">
            Actualizar Lista
          </button>
        </div>

        {isManager && <details className="mt-5 rounded-xl border border-slate-200 p-4 text-sm">
          <summary className="font-bold cursor-pointer">Privacidad y conservación de evidencias</summary>
          <p className="my-3">Fotos privadas. La eliminación automática requiere una política aprobada. Las fotos históricas sin fecha conocida se conservan hasta revisión; la retención legal impide eliminarlas.</p>
          <p>Política actual: {cleanup?.policy.approved_days ? `${cleanup.policy.approved_days} días` : 'sin eliminación automática aprobada'}.</p>
          <div className="my-3 flex flex-wrap gap-2 items-center">
            <label>Días de conservación <input aria-label="Días de conservación" type="number" min="1" max="3650" value={retentionDays} onChange={e => setRetentionDays(e.target.value)} className="border rounded p-2 w-24" /></label>
            <button disabled={policyBusy} onClick={() => void saveRetention(Number(retentionDays))} className="border rounded p-2">Aprobar política</button>
            <button disabled={policyBusy} onClick={() => void saveRetention(null)} className="border rounded p-2">Pausar eliminación</button>
            <button onClick={() => void loadCleanup()} className="border rounded p-2">Actualizar estado</button>
            <button onClick={async () => {
              const origin = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin;
              const { error } = await supabase.rpc('actv_evidence_adopt_legacy', { p_origin: origin });
              if (error) alert(error.message); else await loadCleanup();
            }} className="border rounded p-2">Vincular fotos históricas de este servidor</button>
          </div>
          <p>Referencias históricas por revisar: {cleanup?.unmapped_legacy ?? '…'}. Trabajos de limpieza: {cleanup?.queue.length ?? 0}.</p>
          {cleanup?.queue.filter(q => q.state !== 'done').map(q => <p key={q.evidence_id} className="mt-2 text-amber-800">{q.evidence_id}: {q.state}, intentos {q.attempts}{q.last_error ? ` · ${q.last_error}` : ''}</p>)}
        </details>}

        {/* BOTONES DE VISTA (PENDIENTES VS ENTREGADOS) */}
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-5 mt-6">
          <div className="flex bg-slate-100 p-1.5 rounded-xl w-full md:w-auto shadow-inner">
            <button
              aria-pressed={vistaActual === 'pendientes'}
              onClick={() => { setVistaActual('pendientes'); setPaginaActual(1); }}
              className={`flex-1 md:flex-none px-6 py-2.5 rounded-lg text-sm font-bold transition-all duration-300 ${vistaActual === 'pendientes' ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-200/50' : 'text-slate-500 hover:text-slate-700'}`}
            >
              Kits Pendientes
            </button>
            <button
              aria-pressed={vistaActual === 'entregados'}
              onClick={() => { setVistaActual('entregados'); setPaginaActual(1); }}
              className={`flex-1 md:flex-none px-6 py-2.5 rounded-lg text-sm font-bold transition-all duration-300 ${vistaActual === 'entregados' ? 'bg-white text-green-600 shadow-sm ring-1 ring-slate-200/50' : 'text-slate-500 hover:text-slate-700'}`}
            >
              Historial de Entregas
            </button>
          </div>

          {vistaActual === 'entregados' && (userRole === 'Administrador' || userRole === 'Moderador') && (
            <div className="flex gap-2 w-full md:w-auto">
              <button onClick={exportarCSV} className="flex-1 md:flex-none text-xs font-bold text-white bg-green-600 hover:bg-green-700 px-4 py-2.5 rounded-xl transition-all shadow-sm active:scale-95 flex items-center justify-center">
                <Download className="w-4 h-4 md:mr-1.5" /> <span className="hidden md:inline">CSV</span>
              </button>
              <button onClick={exportarXML} className="flex-1 md:flex-none text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 px-4 py-2.5 rounded-xl transition-all shadow-sm active:scale-95 flex items-center justify-center">
                <FileCode2 className="w-4 h-4 md:mr-1.5" /> <span className="hidden md:inline">XML</span>
              </button>
            </div>
          )}
        </div>

        {/* FILTROS DE BÚSQUEDA Y CARRERA */}
        <div className="flex flex-col md:flex-row gap-4 bg-slate-50 p-4 rounded-2xl border border-slate-100 mt-6">
          <div className="relative w-full md:w-2/3 group">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 group-focus-within:text-slate-900 transition-colors" />
            <input
              ref={kitSearch}
              type="search"
              aria-label="Folio o nombre para entrega de kit"
              placeholder="Folio o nombre del participante"
              className="w-full bg-white border border-slate-200 p-3.5 pl-11 rounded-xl outline-none text-sm focus:ring-4 focus:ring-slate-900/5 focus:border-slate-400 text-slate-900 font-medium placeholder:font-normal placeholder:text-slate-400 shadow-sm transition-all"
              value={busqueda}
              onChange={(e) => { setBusqueda(e.target.value); setPaginaActual(1); setDeliveryNotice(''); }}
            />
          </div>
          {!eventId && <div className="w-full md:w-1/3 relative">
            <Package className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
            <select
              className="w-full bg-white border border-slate-200 p-3.5 pl-11 rounded-xl outline-none text-sm text-slate-900 font-bold shadow-sm appearance-none cursor-pointer focus:ring-4 focus:ring-slate-900/5 focus:border-slate-400 transition-all"
              value={selectedEvent}
              aria-label="Carrera para entrega de kits"
              onChange={(e) => onSelectEvent(e.target.value)}
            >
              <option value="">Selecciona una carrera</option>
              {eventosDropdown.map((ev) => <option key={ev.id} value={ev.id}>{ev.nombre_carrera}</option>)}
            </select>
            <ChevronDown className="absolute right-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
          </div>}
        </div>
      </div>

      {loadError && <p role="alert" className="rounded bg-amber-50 p-4 text-amber-900">{loadError}</p>}
      <p role="status" className={deliveryNotice ? 'rounded bg-green-50 p-4 font-semibold text-green-900' : 'sr-only'}>{deliveryNotice}</p>
      {cargando ? (
        <p role="status" className="px-4 py-6 text-slate-700">Consultando kits…</p>
      ) : (
        <>
          {/* GRID DE TARJETAS */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
            {filtradosPaginados.map((i) => (
              <div key={i.id} className={`p-6 rounded-3xl border transition-all duration-300 group hover:-translate-y-1 ${i.kit_entregado ? 'bg-green-50/30 border-green-100 hover:shadow-md' : 'bg-white border-slate-200 shadow-sm hover:shadow-md hover:border-slate-300'}`}>

                <div className="flex justify-between items-start mb-4">
                  <span className="text-2xl font-black text-slate-800 tracking-tighter">{i.folio_asignado}</span>
                  {i.kit_entregado ? (
                    <span className="bg-green-100 text-green-700 text-[10px] font-black uppercase px-2.5 py-1 rounded border border-green-200 flex items-center tracking-widest"><CheckCircle className="w-3 h-3 mr-1"/> Entregado</span>
                  ) : i.entry_allowed !== true ? (
                    <span className="bg-amber-100 text-amber-800 text-[10px] font-bold uppercase px-2.5 py-1 rounded border border-amber-200">Revisar pago</span>
                  ) : (
                    <span className="bg-amber-100 text-amber-700 text-[10px] font-black uppercase px-2.5 py-1 rounded border border-amber-200 tracking-widest">Pendiente</span>
                  )}
                </div>

                <div className="mb-5">
                  <h4 className="font-bold text-slate-900 leading-tight text-lg">{[i.atletas?.nombre, i.atletas?.apellido].filter(Boolean).join(' ') || 'Nombre no registrado'}</h4>
                  <p className="text-[11px] font-medium text-slate-500 uppercase mt-1.5 line-clamp-1 flex items-center">
                    <Calendar className="w-3 h-3 mr-1"/> {i.eventos?.nombre_carrera}
                  </p>
                  {i.actv_eligible == null && <p className="mt-1 text-xs text-slate-500">Registro histórico · pago sin validar en ACTV</p>}
                </div>

                <div className="flex gap-2 mb-5 text-xs font-bold">
                  <span className="bg-slate-50 text-slate-600 px-2.5 py-1.5 rounded-lg border border-slate-200">Talla: <span className="text-slate-900">{i.atletas?.talla_playera ?? 'No registrada'}</span></span>
                  <span className="bg-slate-50 text-slate-600 px-2.5 py-1.5 rounded-lg border border-slate-200 line-clamp-1">{i.paquete_comprado}</span>
                </div>

                <div className="pt-4 border-t border-slate-100">
                  {!i.kit_entregado && i.entry_allowed !== true && <p className="mb-3 text-sm text-amber-900">El acceso de este folio no está vigente. Consulta su inscripción antes de entregar el kit.</p>}
                  {!i.kit_entregado ? (
                    <button disabled={i.entry_allowed !== true} onClick={() => setModalEntrega(i)} className="w-full py-3.5 bg-slate-900 hover:bg-black text-white rounded-xl text-sm font-black uppercase tracking-widest transition-all active:scale-95 shadow-md flex justify-center items-center disabled:opacity-45">
                      <Package className="w-4 h-4 mr-2"/> Entregar Kit
                    </button>
                  ) : (
                    <button disabled={!i.foto_evidencia} onClick={() => void abrirEvidencia(i.id)} className="w-full py-3.5 bg-white border border-slate-200 hover:bg-slate-50 hover:border-slate-300 text-slate-700 rounded-xl text-sm font-bold transition-all active:scale-95 shadow-sm flex justify-center items-center disabled:opacity-50">
                      <Eye className="w-4 h-4 mr-2"/> {i.foto_evidencia ? 'Ver Evidencia' : 'Sin evidencia conservada'}
                    </button>
                  )}
                  {isManager && i.foto_evidencia && <button onClick={() => void cambiarRetencion(i.id)} className="w-full mt-2 border rounded-xl p-2 text-xs font-bold">Consultar / cambiar retención legal</button>}
                </div>
              </div>
            ))}

            {filtradosGlobales.length === 0 && (
              <div className="col-span-full py-16 text-center bg-white rounded-3xl border border-slate-200 shadow-sm">
                <PackageCheck className="w-12 h-12 text-slate-300 mx-auto mb-3" />
                <p className="text-slate-600 font-bold">{busqueda.trim() ? 'No encontramos un kit con ese folio o nombre en esta vista.' : vistaActual === 'pendientes' ? 'No hay kits pendientes.' : 'Todavía no hay entregas registradas.'}</p>
              </div>
            )}
          </div>

          {/* PAGINACIÓN */}
          {totalRegistros > itemsPorPagina && (
            <div className="flex flex-col sm:flex-row justify-between items-center mt-8 bg-white p-5 rounded-3xl border border-slate-200 shadow-sm gap-4">
              <p className="text-xs text-slate-500 font-bold">
                Mostrando <span className="text-slate-900">{indexPrimerItem + 1}</span> a <span className="text-slate-900">{Math.min(indexUltimoItem, totalRegistros)}</span> de <span className="text-orange-600">{totalRegistros}</span> registros
              </p>
              <div className="flex gap-2">
                <button
                  onClick={() => setPaginaActual(prev => Math.max(prev - 1, 1))}
                  disabled={paginaActual === 1}
                  className="px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed flex items-center transition-all shadow-sm"
                >
                  <ChevronLeft className="w-4 h-4 md:mr-1" /> <span className="hidden md:inline">Anterior</span>
                </button>
                <div className="flex items-center px-5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-black text-slate-700">
                  {paginaActual} de {totalPaginas}
                </div>
                <button
                  onClick={() => setPaginaActual(prev => Math.min(prev + 1, totalPaginas))}
                  disabled={paginaActual === totalPaginas}
                  className="px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed flex items-center transition-all shadow-sm"
                >
                  <span className="hidden md:inline">Siguiente</span> <ChevronRight className="w-4 h-4 md:ml-1" />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* MODAL DE CONFIRMACIÓN DE ENTREGA */}
      {isMounted && modalEntrega && createPortal(
        <dialog ref={deliveryDialog} aria-labelledby="kit-delivery-title" onClose={cerrarModal}
          onCancel={event => { if (procesando) event.preventDefault(); }}
          className="actv-reveal m-auto max-h-[90vh] w-[calc(100%_-_2rem)] max-w-md overflow-auto rounded-2xl bg-white backdrop:bg-slate-900/60">
          <div className="relative p-6 sm:p-8">
            <button type="button" aria-label="Cerrar entrega de kit" disabled={procesando} onClick={() => deliveryDialog.current?.close()}
              className="absolute top-4 right-4 rounded-lg bg-slate-100 p-2 text-slate-700 hover:bg-slate-200 disabled:opacity-50"><X size={20}/></button>

            <div className="text-center mb-8">
              <div className="mx-auto bg-slate-900 w-14 h-14 rounded-2xl flex items-center justify-center mb-4 shadow-lg shadow-slate-900/20">
                <Package className="w-7 h-7 text-white"/>
              </div>
              <h3 id="kit-delivery-title" className="text-2xl font-black text-slate-900 tracking-tight leading-none">Entrega de kit</h3>
              <p className="text-[11px] text-slate-400 uppercase font-black tracking-widest mt-2">Folio Asignado: <span className="text-orange-500">{modalEntrega.folio_asignado}</span></p>
            </div>

            <div className="bg-slate-50 p-5 rounded-2xl border border-slate-200 mb-6 text-sm">
              <p className="font-black text-slate-900 text-lg mb-1">{modalEntrega.atletas?.nombre} {modalEntrega.atletas?.apellido}</p>
              <div className="flex justify-between mt-3 border-t border-slate-200 pt-3">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Talla: <span className="text-slate-900">{modalEntrega.atletas?.talla_playera}</span></span>
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Pq: <span className="text-slate-900">{modalEntrega.paquete_comprado}</span></span>
              </div>
            </div>

            <form onSubmit={confirmarEntrega} aria-busy={procesando}>
              <div className="mb-5">
                <p className="mb-2 font-semibold text-slate-900">Fotografía de evidencia</p>
                <p className="mb-3 text-sm text-slate-600">Toma una foto de la identificación o del corredor para registrar una entrega nueva.</p>
                {/* The private preview is a browser-local object URL. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {fotoPreview && <img src={fotoPreview} alt="Vista previa de la evidencia" className="mb-3 h-44 w-full rounded-lg object-cover" />}
                <input ref={photoInput} type="file" aria-label="Fotografía de evidencia" accept="image/*" capture="environment"
                  hidden onChange={handleCapturaFoto} />
                <button type="button" disabled={procesando} onClick={() => photoInput.current?.click()}
                  className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-slate-50 px-4 py-2 font-semibold text-slate-800 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:opacity-50">
                  {fotoPreview ? <Upload size={18} aria-hidden="true"/> : <Camera size={18} aria-hidden="true"/>}
                  {fotoPreview ? 'Cambiar foto' : 'Tomar foto'}
                </button>
              </div>
              {deliveryError && <p role="alert" className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-900">{deliveryError}</p>}
              <button type="submit" disabled={procesando}
                className={`flex min-h-11 w-full items-center justify-center gap-2 rounded-lg px-4 py-2 font-semibold disabled:opacity-50 ${fotoArchivo ? 'bg-slate-900 text-white' : 'border border-slate-300 text-slate-700'}`}>
                {procesando ? 'Consultando la entrega…' : fotoArchivo ? 'Confirmar entrega' : 'Recuperar una entrega anterior'}
              </button>
              {procesando && <p role="status" className="mt-3 text-sm text-slate-600">Espera la confirmación antes de repetir la entrega.</p>}
            </form>
          </div>
        </dialog>,
        document.body
      )}

      {/* MODAL PARA VER LA FOTO DE EVIDENCIA */}
      {isMounted && modalEvidencia && createPortal(
        <div className="fixed inset-0 bg-slate-900/95 backdrop-blur-md flex items-center justify-center z-[9999] p-4" onClick={() => setModalEvidencia(null)}>
          <div className="relative max-w-lg w-full animate-in zoom-in-95 duration-200">
            <button className="absolute -top-12 right-0 text-white/50 hover:text-white transition-colors bg-white/10 p-2 rounded-full"><X size={20}/></button>
            <img src={modalEvidencia} alt="Evidencia de entrega" className="w-full h-auto max-h-[85vh] object-contain rounded-2xl shadow-2xl ring-1 ring-white/20" />
            <div className="text-center mt-6">
              <span className="bg-green-500/20 text-green-400 text-xs font-black uppercase tracking-widest px-4 py-2 rounded-full border border-green-500/30">
                <CheckCircle className="w-3.5 h-3.5 inline-block mr-1.5 -mt-0.5"/> Kit Entregado y Verificado
              </span>
            </div>
          </div>
        </div>,
        document.body
      )}

    </section>
  );
}
