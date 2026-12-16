'use client';


import { useClientReady } from '../lib/use-client-ready';
import type { Registration, StaffScreenProps } from '../lib/legacy-types';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from '../lib/supabase';
import { handoverKit, recoverKitHandover, evidenceBlob, evidenceReference } from '../lib/kit-evidence';
import { Package, CheckCircle, X, Camera, Upload, Eye, ChevronLeft, ChevronRight, Download, FileCode2, Calendar } from 'lucide-react';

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

type KitProps = Pick<StaffScreenProps, 'eventos' | 'userRole' | 'userId'> & {
  eventId?: string;
  initialSelection?: { folio: string; delivered: boolean };
};
export default function TabEntregaKits(props: KitProps) {
  const [chosenEvent, setChosenEvent] = useState('');
  const selectedEvent = props.eventId || chosenEvent || props.eventos[0]?.id || '';
  return <KitEventBody key={selectedEvent} {...props} selectedEvent={selectedEvent} onSelectEvent={setChosenEvent} />;
}
function KitEventBody({ eventos, userRole, eventId, initialSelection, selectedEvent, onSelectEvent }: KitProps & { selectedEvent: string; onSelectEvent: (id: string) => void }) {
  const isMounted = useClientReady();

  const [inscripciones, setInscripciones] = useState<Registration[]>([]);
  const [busqueda, setBusqueda] = useState(initialSelection?.folio ?? '');
  const [cargando, setCargando] = useState(true);
  const [totalRegistros, setTotalRegistros] = useState(0);
  const [loadError, setLoadError] = useState('');
  const loadGeneration = React.useRef(0);

  const [vistaActual, setVistaActual] = useState<'pendientes' | 'entregados'>(initialSelection?.delivered ? 'entregados' : 'pendientes');

  const [paginaActual, setPaginaActual] = useState(1);
  const itemsPorPagina = 25;


  const [modalEntrega, setModalEntrega] = useState<Registration | null>(null);
  const [fotoArchivo, setFotoArchivo] = useState<File | null>(null);
  const [fotoPreview, setFotoPreview] = useState<string | null>(null);
  const [procesando, setProcesando] = useState(false);
  const [deliveryError, setDeliveryError] = useState('');
  const [deliveryNotice, setDeliveryNotice] = useState('');
  const deliveryDialog = useRef<HTMLDialogElement>(null);
  const evidenceDialog = useRef<HTMLDialogElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const kitSearch = useRef<HTMLInputElement>(null);
  const restoreSearch = useRef(false);
  useEffect(() => {
    if (initialSelection && isMounted) kitSearch.current?.focus();
  }, [initialSelection, isMounted]);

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
  useEffect(() => {
    if (modalEvidencia && evidenceDialog.current && !evidenceDialog.current.open) evidenceDialog.current.showModal();
  }, [modalEvidencia]);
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

  const cargarDatos = useCallback(async (signal?: AbortSignal) => {
    const generation = ++loadGeneration.current;
    setCargando(true); setLoadError('');
    if (!selectedEvent) { setInscripciones([]); setTotalRegistros(0); setCargando(false); return; }
    const request = supabase.rpc('actv_operations_roster', {
      p_event_id: selectedEvent, p_query: busqueda.trim(), p_offset: (paginaActual - 1) * itemsPorPagina,
      p_limit: itemsPorPagina, p_filter: vistaActual === 'pendientes' ? 'pending' : 'delivered',
    });
    const { data, error } = await (signal ? request.abortSignal(signal) : request);
    if (signal?.aborted || generation !== loadGeneration.current) return;
    if (error || !data?.can_sell) { setInscripciones([]); setTotalRegistros(0); setLoadError(error?.message || 'Sin acceso actual a la entrega de kits.'); }
    else { setInscripciones(data.rows as Registration[]); setTotalRegistros(data.total); }
    setCargando(false);
  }, [selectedEvent, busqueda, paginaActual, vistaActual]);
  useEffect(() => {
    const request = new AbortController();
    const timer = setTimeout(() => { void cargarDatos(request.signal); }, 180);
    return () => { clearTimeout(timer); request.abort(); };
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
    <section className="actv-reveal space-y-4">

      {/* CABECERA */}
      <div className="rounded-xl border border-[var(--actv-rule)] bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-xl font-black text-slate-900 flex items-center tracking-tight">
              Entrega de kits
            </h2>
            <p className="text-sm text-slate-600 mt-1">Busca el folio, verifica el kit y registra la entrega con una foto.</p>
          </div>
          <button type="button" disabled={cargando} onClick={() => void cargarDatos()} className="min-h-11 rounded-lg border border-[var(--actv-rule)] px-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50">
            Actualizar
          </button>
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,28rem)_minmax(0,16rem)]">
          <label className="grid gap-1 text-sm font-semibold">Folio o nombre para entrega de kit
            <input ref={kitSearch} type="search" className="actv-control" placeholder="Ej. ACTV-042 o Ana Torres"
              maxLength={120} value={busqueda} onChange={e => { setBusqueda(e.target.value); setPaginaActual(1); setDeliveryNotice(''); }}/>
          </label>
          {!eventId && <label className="grid gap-1 text-sm font-semibold">Carrera para entrega de kits
            <select className="actv-control" value={selectedEvent} onChange={e => onSelectEvent(e.target.value)}>
              <option value="">Selecciona una carrera</option>
              {eventosDropdown.map(ev => <option key={ev.id} value={ev.id}>{ev.nombre_carrera}</option>)}
            </select>
          </label>}
        </div>

        {/* BOTONES DE VISTA (PENDIENTES VS ENTREGADOS) */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <fieldset className="flex flex-wrap gap-2">
            <legend className="sr-only">Estado de entrega</legend>
            <label className="actv-choice"><input type="radio" name="kit-view" value="pending" checked={vistaActual === 'pendientes'}
              onChange={() => { setVistaActual('pendientes'); setPaginaActual(1); }}/><span>Kits pendientes</span></label>
            <label className="actv-choice"><input type="radio" name="kit-view" value="delivered" checked={vistaActual === 'entregados'}
              onChange={() => { setVistaActual('entregados'); setPaginaActual(1); }}/><span>Historial de entregas</span></label>
          </fieldset>

          {vistaActual === 'entregados' && (userRole === 'Administrador' || userRole === 'Moderador') && (
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={exportarCSV} className="flex min-h-11 items-center gap-2 rounded-lg border border-[var(--actv-rule)] bg-white px-3 text-sm font-semibold">
                <Download size={16} aria-hidden="true"/> Exportar CSV
              </button>
              <button type="button" onClick={exportarXML} className="flex min-h-11 items-center gap-2 rounded-lg border border-[var(--actv-rule)] bg-white px-3 text-sm font-semibold">
                <FileCode2 size={16} aria-hidden="true"/> Exportar XML
              </button>
            </div>
          )}
        </div>

      </div>

      {loadError && <p role="alert" className="rounded bg-amber-50 p-4 text-amber-900">{loadError}</p>}
      <p role="status" className={deliveryNotice ? 'actv-feedback rounded-lg bg-green-50 p-3 font-semibold text-green-900' : 'sr-only'}>{deliveryNotice}</p>
      {cargando ? (
        <p role="status" className="px-4 py-6 text-slate-700">Consultando kits…</p>
      ) : (
        <>
          {/* GRID DE TARJETAS */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
            {filtradosPaginados.map((i) => (
              <article key={i.id} className="rounded-xl border border-[var(--actv-rule)] bg-white px-4 py-3">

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
                    <button type="button" disabled={i.entry_allowed !== true} onClick={() => setModalEntrega(i)} className="flex min-h-11 w-full items-center justify-center rounded-lg bg-[var(--actv-ink)] px-3 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-45">
                      <Package className="w-4 h-4 mr-2"/> Entregar Kit
                    </button>
                  ) : (
                    <button disabled={!i.foto_evidencia} onClick={() => void abrirEvidencia(i.id)} className="w-full py-3.5 bg-white border border-slate-200 hover:bg-slate-50 hover:border-slate-300 text-slate-700 rounded-xl text-sm font-bold transition-all active:scale-95 shadow-sm flex justify-center items-center disabled:opacity-50">
                      <Eye className="w-4 h-4 mr-2"/> {i.foto_evidencia ? 'Ver Evidencia' : 'Sin evidencia conservada'}
                    </button>
                  )}
                  {isManager && i.foto_evidencia && <button onClick={() => void cambiarRetencion(i.id)} className="w-full mt-2 border rounded-xl p-2 text-xs font-bold">Consultar / cambiar retención legal</button>}
                </div>
              </article>
            ))}

            {filtradosGlobales.length === 0 && !loadError && (
              <div className="col-span-full rounded-xl border border-[var(--actv-rule)] bg-white p-4">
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

      {/* MODAL DE CONFIRMACIÓN DE ENTREGA */}
      {isMounted && modalEntrega && createPortal(
        <dialog ref={deliveryDialog} data-actv-december aria-labelledby="kit-delivery-title" onClose={cerrarModal}
          onCancel={event => { if (procesando) event.preventDefault(); }}
          className="actv-reveal m-auto max-h-[90vh] w-[calc(100%_-_2rem)] max-w-md overflow-auto rounded-2xl bg-white backdrop:bg-slate-900/60">
          <div className="relative p-6 sm:p-8">
            <button type="button" aria-label="Cerrar entrega de kit" disabled={procesando} onClick={() => deliveryDialog.current?.close()}
              className="absolute top-4 right-4 rounded-lg bg-slate-100 p-2 text-slate-700 hover:bg-slate-200 disabled:opacity-50"><X size={20}/></button>

            <div className="mb-4 pr-10">
              <h3 id="kit-delivery-title" className="text-2xl font-bold text-slate-900">Entrega de kit</h3>
              <p className="mt-1 text-sm text-slate-700">Folio <strong className="tabular-nums text-slate-900">{modalEntrega.folio_asignado}</strong></p>
            </div>

            <div className="mb-4 rounded-xl border border-[var(--actv-rule)] bg-[var(--actv-paper)] p-4">
              <p className="text-lg font-semibold text-slate-900">{[modalEntrega.atletas?.nombre, modalEntrega.atletas?.apellido].filter(Boolean).join(' ') || 'Nombre no registrado'}</p>
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-700">
                <span>Talla <strong className="text-slate-900">{modalEntrega.atletas?.talla_playera ?? 'No registrada'}</strong></span>
                <span>Paquete <strong className="text-slate-900">{modalEntrega.paquete_comprado ?? 'No registrado'}</strong></span>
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
        <dialog ref={evidenceDialog} data-actv-december aria-labelledby="kit-evidence-title" onClose={() => setModalEvidencia(null)}
          className="actv-reveal m-auto max-h-[90vh] w-[calc(100%_-_2rem)] max-w-xl overflow-auto rounded-xl bg-white p-4 backdrop:bg-slate-900/70">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 id="kit-evidence-title" className="text-lg font-semibold">Evidencia de entrega</h3>
            <button type="button" aria-label="Cerrar evidencia de entrega" onClick={() => evidenceDialog.current?.close()}
              className="grid size-11 place-items-center rounded-lg border border-[var(--actv-rule)]"><X size={20} aria-hidden="true"/></button>
          </div>
          {/* An authorized private download produces a browser-local object URL. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={modalEvidencia} alt="Fotografía privada del kit entregado" className="max-h-[70vh] w-full rounded-lg object-contain"/>
        </dialog>,
        document.body
      )}

    </section>
  );
}
