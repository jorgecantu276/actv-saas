'use client';


import { useClientReady } from '../lib/use-client-ready';
import type { Registration, StaffScreenProps } from '../lib/legacy-types';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import station from './EventOperations.module.css';
import { supabase } from '../lib/supabase';
import { readExportSnapshot, spreadsheetCell } from '../lib/complete-export';
import { handoverKit, recoverKitHandover, evidenceBlob, evidenceReference } from '../lib/kit-evidence';
import { Package, CheckCircle, X, Camera, Upload, Eye, ChevronLeft, ChevronRight, Download, FileCode2, Calendar, Clock3, ShieldAlert, RefreshCw } from 'lucide-react';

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
  onReviewFolio?: (folio: string) => void;
};
export default function TabEntregaKits(props: KitProps) {
  const [chosenEvent, setChosenEvent] = useState('');
  const selectedEvent = props.eventId || chosenEvent || props.eventos[0]?.id || '';
  return <KitEventBody key={selectedEvent} {...props} selectedEvent={selectedEvent} onSelectEvent={setChosenEvent} />;
}
function KitEventBody({ eventos, userRole, eventId, initialSelection, onReviewFolio, selectedEvent, onSelectEvent }: KitProps & { selectedEvent: string; onSelectEvent: (id: string) => void }) {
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
  const [policyFeedback, setPolicyFeedback] = useState("");
  const [stationFeedback, setStationFeedback] = useState<{text: string; error: boolean} | null>(null);
  const exportController = useRef<AbortController | null>(null);
  const [exporting, setExporting] = useState(false);
  useEffect(() => () => exportController.current?.abort(), []);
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
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650)) return setPolicyFeedback('Indica entre 1 y 3650 días.');
    setPolicyBusy(true);
    const { error } = await supabase.rpc('actv_evidence_policy', { p_days: days });
    setPolicyBusy(false);
    if (error) setPolicyFeedback(error.message); else { setPolicyFeedback(""); await loadCleanup(); }
  };
  const abrirEvidencia = async (registration: string) => {
    try { setModalEvidencia(await evidenceBlob(registration)); }
    catch (error) { setStationFeedback({text: error instanceof Error ? error.message : 'Evidencia no disponible.', error: true}); }
  };
  const cambiarRetencion = async (registration: string) => {
    try {
      const evidence = await evidenceReference(registration);
      const { error } = await supabase.rpc('actv_evidence_hold', { p_evidence: evidence.id, p_hold: !evidence.legal_hold });
      if (error) throw error;
      setStationFeedback({text: evidence.legal_hold ? 'Retención legal retirada.' : 'Retención legal activada: esta foto no se elimina.', error: false});
      await loadCleanup();
    } catch (error) { setStationFeedback({text: error instanceof Error ? error.message : 'No se pudo cambiar la retención.', error: true}); }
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
  const exportDeliveries = async (format: 'csv' | 'xml') => {
    if (exportController.current) return;
    const controller = new AbortController();
    exportController.current = controller;
    setExporting(true);
    setStationFeedback({text: 'Preparando la exportación de entregas…', error: false});
    try {
      const exportados = await readExportSnapshot<Registration>({ p_kind: 'roster', p_event_id: selectedEvent,
        p_query: busqueda.trim(), p_filter: vistaActual === 'pendientes' ? 'pending' : 'delivered' }, controller.signal);
      const fields = ['Folio', 'Corredor', 'Evento', 'Talla', 'Paquete', 'Estado', 'Evidencia privada'];
      const rows = exportados.map(i => [
        i.folio_asignado, `${i.atletas?.nombre || ''} ${i.atletas?.apellido || ''}`, i.eventos?.nombre_carrera || '',
        i.atletas?.talla_playera || '', i.paquete_comprado || '', i.kit_entregado ? 'Entregado' : 'Pendiente',
        i.foto_evidencia ? 'Disponible con acceso autorizado' : 'Sin Evidencia',
      ]);
      const csv = [fields, ...rows].map(row => row.map(value => '"' + spreadsheetCell(value).replaceAll('"', '""') + '"').join(',')).join('\n');
      const escapeXML = (value: unknown) => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
      const tags = ['folio', 'corredor', 'evento', 'talla', 'paquete', 'estado', 'evidencia'];
      const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<reporte_entregas>\n' + rows.map(row => (
        '  <registro>\n' + row.map((value, index) => `    <${tags[index]}>${escapeXML(value)}</${tags[index]}>`).join('\n') + '\n  </registro>\n'
      )).join('') + '</reporte_entregas>';
      const blob = new Blob([format === 'csv' ? '\uFEFF' + csv : xml], { type: format === 'csv' ? 'text/csv;charset=utf-8;' : 'text/xml;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url; link.download = `Reporte_Entregas_ACTV.${format}`;
      document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
      setStationFeedback({text: `${rows.length} entregas incluidas en el archivo.`, error: false});
    } catch (error) {
      if (!controller.signal.aborted) setStationFeedback({text: error instanceof Error ? error.message : 'No se completó la exportación.', error: true});
    } finally {
      exportController.current = null;
      if (!controller.signal.aborted) setExporting(false);
    }
  };

  return (
    <section className={station.kitWorkspace}>
      {stationFeedback && <p role={stationFeedback.error ? "alert" : "status"} className="actv-feedback m-4" data-console-feedback={stationFeedback.error ? "error" : "success"}>{stationFeedback.text}</p>}

      {/* CABECERA */}
      <div className={station.kitSearchPanel}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-sm text-slate-600">Busca el folio, verifica la talla y toma una foto al entregar el kit.</p>
          </div>
          <button data-actv-command="text" type="button" disabled={cargando} onClick={() => void cargarDatos()}>
            <RefreshCw size={17} aria-hidden="true" /> Actualizar
          </button>
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,28rem)_minmax(0,16rem)]">
          <label className="grid gap-1 text-sm font-semibold">Folio, nombre o teléfono para entrega de kit
            <input ref={kitSearch} type="search" className="actv-control" disabled={exporting} placeholder="Ej. ACTV-042, Ana Torres o teléfono"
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
          <fieldset className="flex flex-wrap gap-2" disabled={exporting}>
            <legend className="sr-only">Estado de entrega</legend>
            <label className="actv-choice"><input type="radio" name="kit-view" value="pending" checked={vistaActual === 'pendientes'}
              onChange={() => { setVistaActual('pendientes'); setPaginaActual(1); }}/><span>Kits pendientes</span></label>
            <label className="actv-choice"><input type="radio" name="kit-view" value="delivered" checked={vistaActual === 'entregados'}
              onChange={() => { setVistaActual('entregados'); setPaginaActual(1); }}/><span>Historial de entregas</span></label>
          </fieldset>

          {vistaActual === 'entregados' && (userRole === 'Administrador' || userRole === 'Moderador') && (
            <div className="flex flex-wrap gap-2">
              <button data-actv-command="secondary" type="button" disabled={exporting || cargando || Boolean(loadError)} onClick={() => void exportDeliveries('csv')}>
                <Download size={16} aria-hidden="true"/> Exportar CSV
              </button>
              <button data-actv-command="secondary" type="button" disabled={exporting || cargando || Boolean(loadError)} onClick={() => void exportDeliveries('xml')}>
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
          <div className={station.kitQueue} aria-label="Kits de la carrera">
            {filtradosPaginados.length > 0 && <div className={station.kitQueueHead} aria-hidden="true"><span>Folio</span><span>Participante</span><span>Kit y talla</span><span>Estado</span><span>Acción</span></div>}
            <ul className={station.kitQueueList}>
              {filtradosPaginados.map(i => <li key={i.id} className={station.kitQueueRow}>
                <div className={station.kitFolio}><span>{i.folio_asignado}</span></div>
                <div className={station.kitParticipant}>
                  <strong>{[i.atletas?.nombre, i.atletas?.apellido].filter(Boolean).join(' ') || 'Nombre no registrado'}</strong>
                  {!eventId && <p><Calendar size={14} aria-hidden="true" />{i.eventos?.nombre_carrera}</p>}
                  {i.actv_eligible == null && <p>Registro histórico · pago sin validar en ACTV</p>}
                </div>
                <div className={station.kitPackage}><span>{i.paquete_comprado || 'Paquete no registrado'}</span><strong>Talla {i.atletas?.talla_playera ?? 'No registrada'}</strong></div>
                <div className={station.kitQueueStatus} data-kit-state={i.kit_entregado ? 'delivered' : i.entry_allowed === true ? 'pending' : 'review'}>
                  {i.kit_entregado ? <><CheckCircle size={17} aria-hidden="true" /> Entregado</> : i.entry_allowed !== true ? <><ShieldAlert size={17} aria-hidden="true" /> Revisar pago</> : <><Clock3 size={17} aria-hidden="true" /> Pendiente</>}
                </div>
                <div className={station.kitQueueActions}>
                  {!i.kit_entregado && i.entry_allowed !== true && <p>Acceso no vigente. Consulta su inscripción antes de entregar.</p>}
                  {!i.kit_entregado && i.entry_allowed !== true && onReviewFolio ? <button data-actv-command="secondary" type="button" onClick={() => onReviewFolio(i.folio_asignado)}>Consultar folio</button> : !i.kit_entregado ? <button data-actv-command="primary" type="button" disabled={i.entry_allowed !== true} onClick={() => setModalEntrega(i)}>
                    <Package size={18} aria-hidden="true" /> Entregar Kit
                  </button> : <button data-actv-command="secondary" type="button" disabled={!i.foto_evidencia} onClick={() => void abrirEvidencia(i.id)}>
                    <Eye size={18} aria-hidden="true" /> {i.foto_evidencia ? 'Ver Evidencia' : 'Sin evidencia conservada'}
                  </button>}
                  {i.kit_entregado && onReviewFolio && <button data-actv-command="text" type="button" onClick={() => onReviewFolio(i.folio_asignado)}>Consultar folio</button>}
                  {isManager && i.foto_evidencia && <button data-actv-command="text" type="button" onClick={() => void cambiarRetencion(i.id)}>Consultar / cambiar retención legal</button>}
                </div>
              </li>)}
            </ul>
            {filtradosGlobales.length === 0 && !loadError && <div className={station.kitQueueEmpty}>
              <p>{busqueda.trim() ? 'No encontramos un kit con ese folio o nombre en esta vista.' : vistaActual === 'pendientes' ? 'No hay kits pendientes.' : 'Todavía no hay entregas registradas.'}</p>
              {busqueda.trim() && <button data-actv-command="secondary" type="button" onClick={() => {setVistaActual(vistaActual === 'pendientes' ? 'entregados' : 'pendientes');setPaginaActual(1);}}>{vistaActual === 'pendientes' ? 'Buscar en kits entregados' : 'Buscar en kits pendientes'}</button>}
            </div>}
          </div>

          {/* PAGINACIÓN */}
          {totalRegistros > itemsPorPagina && (
            <div className="flex flex-col sm:flex-row justify-between items-center mt-8 bg-white p-5 rounded-3xl border border-slate-200 shadow-sm gap-4">
              <p className="text-xs text-slate-500 font-bold">
                Mostrando <span className="text-slate-900">{indexPrimerItem + 1}</span> a <span className="text-slate-900">{Math.min(indexUltimoItem, totalRegistros)}</span> de <span className="text-orange-600">{totalRegistros}</span> registros
              </p>
              <div className="flex gap-2">
                <button data-actv-command="text" aria-label="Página anterior"
                  onClick={() => setPaginaActual(prev => Math.max(prev - 1, 1))}
                  disabled={paginaActual === 1}
                >
                  <ChevronLeft className="w-4 h-4 md:mr-1" /> <span className="hidden md:inline">Anterior</span>
                </button>
                <div className="flex items-center px-5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-black text-slate-700">
                  {paginaActual} de {totalPaginas}
                </div>
                <button data-actv-command="text" aria-label="Página siguiente"
                  onClick={() => setPaginaActual(prev => Math.min(prev + 1, totalPaginas))}
                  disabled={paginaActual === totalPaginas}
                >
                  <span className="hidden md:inline">Siguiente</span> <ChevronRight className="w-4 h-4 md:ml-1" />
                </button>
              </div>
            </div>
          )}
        </>
      )}

        {isManager && <details data-console-disclosure className="mt-5">
          <summary data-actv-disclosure><ShieldAlert size={20} aria-hidden="true" /><span data-console-disclosure-copy><strong>Privacidad y conservación de evidencias</strong><span>{cleanup ? (cleanup.policy.approved_days ? `${cleanup.policy.approved_days} días de conservación` : "Sin eliminación automática aprobada") : "Consultar política"}</span></span></summary>
          <div data-console-disclosure-body>
          {policyFeedback && <p role="alert" className="actv-feedback" data-console-feedback="error">{policyFeedback}</p>}
          <p className="my-3">Fotos privadas. La eliminación automática requiere una política aprobada. Las fotos históricas sin fecha conocida se conservan hasta revisión; la retención legal impide eliminarlas.</p>
          <h3 className="font-semibold">Política de conservación</h3>
          <div data-console-disclosure-form>
            <label className="text-sm font-semibold">Días de conservación <input data-actv-field aria-label="Días de conservación" type="number" min="1" max="3650" value={retentionDays} onChange={e => setRetentionDays(e.target.value)} className="border rounded p-2 w-24" /></label>
            <button data-actv-command="primary" disabled={policyBusy} onClick={() => void saveRetention(Number(retentionDays))}>Aprobar política</button>
            <button data-actv-command="danger" disabled={policyBusy} onClick={() => void saveRetention(null)}>Pausar eliminación</button>
            </div>
          <section data-console-disclosure-maintenance>
            <h3 className="font-semibold">Fotos históricas y limpieza</h3>
            <p>Referencias históricas por revisar: {cleanup?.unmapped_legacy ?? '…'}. Trabajos de limpieza: {cleanup?.queue.length ?? 0}.</p>
            <div className="flex flex-wrap gap-2">
            <button data-actv-command="text" onClick={() => void loadCleanup()}><RefreshCw size={16} aria-hidden="true" /> Actualizar estado</button>
            <button data-actv-command="secondary" onClick={async () => {
              const origin = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin;
              const { error } = await supabase.rpc('actv_evidence_adopt_legacy', { p_origin: origin });
              if (error) setPolicyFeedback(error.message); else { setPolicyFeedback(""); await loadCleanup(); }
            }}>Vincular fotos históricas de este servidor</button>
          </div>
          </section>
          {cleanup?.queue.filter(q => q.state !== 'done').map(q => <p key={q.evidence_id} className="mt-2 text-amber-800">{q.evidence_id}: {q.state}, intentos {q.attempts}{q.last_error ? ` · ${q.last_error}` : ''}</p>)}
          </div>
        </details>}

      {/* MODAL DE CONFIRMACIÓN DE ENTREGA */}
      {isMounted && modalEntrega && createPortal(
        <dialog ref={deliveryDialog} data-actv-december data-actv-window data-console-dialog="kit" aria-labelledby="kit-delivery-title" onClose={cerrarModal}
          onCancel={event => { if (procesando) event.preventDefault(); }}
          className="actv-reveal m-auto max-h-[90vh] w-[calc(100%_-_2rem)] max-w-md overflow-auto rounded-2xl bg-white backdrop:bg-slate-900/60">
          <header data-console-dialog-heading><div data-console-dialog-title><Package size={23} aria-hidden="true" /><div><h3 id="kit-delivery-title">Entrega de kit</h3><p>Folio <strong className="tabular-nums">{modalEntrega.folio_asignado}</strong></p></div></div><button data-actv-command="secondary" data-console-dialog-close type="button" aria-label="Cerrar entrega de kit" disabled={procesando} onClick={() => deliveryDialog.current?.close()}><X size={18} aria-hidden="true" /> Cerrar</button></header>
          <div data-console-dialog-body>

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
                <button data-actv-command={fotoPreview ? "secondary" : "primary"} type="button" disabled={procesando} onClick={() => photoInput.current?.click()}
                  className="w-full">
                  {fotoPreview ? <Upload size={18} aria-hidden="true"/> : <Camera size={18} aria-hidden="true"/>}
                  {fotoPreview ? 'Cambiar foto' : 'Tomar foto'}
                </button>
              </div>
              {deliveryError && <p role="alert" className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-900">{deliveryError}</p>}
              <button data-actv-command={fotoArchivo ? 'primary' : 'secondary'} type="submit" disabled={procesando}
                className="w-full">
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
        <dialog ref={evidenceDialog} data-actv-december data-actv-window data-console-dialog="evidence" aria-labelledby="kit-evidence-title" onClose={() => setModalEvidencia(null)}
          className="actv-reveal m-auto max-h-[90vh] w-[calc(100%_-_2rem)] max-w-xl overflow-auto rounded-xl bg-white backdrop:bg-slate-900/70">
          <header data-console-dialog-heading><div data-console-dialog-title><Camera size={23} aria-hidden="true" /><div><h3 id="kit-evidence-title">Evidencia de entrega</h3></div></div><button data-actv-command="secondary" data-console-dialog-close type="button" aria-label="Cerrar evidencia de entrega" onClick={() => evidenceDialog.current?.close()}><X size={18} aria-hidden="true" /> Cerrar</button></header>
          {/* An authorized private download produces a browser-local object URL. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <div data-console-dialog-body><img src={modalEvidencia} alt="Fotografía privada del kit entregado" className="max-h-[70vh] w-full rounded-lg object-contain"/></div>
        </dialog>,
        document.body
      )}

    </section>
  );
}
