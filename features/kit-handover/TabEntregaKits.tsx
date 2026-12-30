'use client';


import { measureOperation } from '@/shared/performance';
import { useClientReady } from '../../shared/ui/use-client-ready';
import type { Registration, StaffScreenProps } from '../event-operations/staff-types';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import station from '../event-operations/EventOperations.module.css';
import counter from '../point-of-sale/SaleStation.module.css';
import { supabase } from '../../shared/supabase/client';
import { countOutstandingKits } from './kit-counts';
import { readExportSnapshot, spreadsheetCell } from '../event-operations/complete-export';
import { handoverKit, recoverKitHandover, acknowledgeKitHandover, hasPendingKitHandover, evidenceBlob, evidenceReference, kitEvidenceStatus } from './kit-evidence';
import OperationsDialog, { OperationsConfirm } from '../../shared/ui/OperationsDialog';
import KitCustodyCorrection from './KitCustodyCorrection';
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
      img.onerror = () => reject(new Error('El archivo no es una imagen válida.'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 800 / Math.max(img.naturalWidth, img.naturalHeight));
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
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
      img.src = event.target?.result as string;
    };
  });
};

type KitProps = Pick<StaffScreenProps, 'eventos' | 'userRole' | 'userId'> & {
  eventId?: string;
  initialSelection?: { folio: string; delivered: boolean };
  onReviewFolio?: (folio: string) => void;
  onOpenMaintenance?: () => void;
};
export default function TabEntregaKits(props: KitProps) {
  const [chosenEvent, setChosenEvent] = useState('');
  const selectedEvent = props.eventId || chosenEvent || props.eventos[0]?.id || '';
  return <KitEventBody key={selectedEvent} {...props} selectedEvent={selectedEvent} onSelectEvent={setChosenEvent} />;
}
function KitEventBody({ eventos, userRole, userId, eventId, initialSelection, onReviewFolio, onOpenMaintenance, selectedEvent, onSelectEvent }: KitProps & { selectedEvent: string; onSelectEvent: (id: string) => void }) {
  const isMounted = useClientReady();

  const [inscripciones, setInscripciones] = useState<Registration[]>([]);
  const [busqueda, setBusqueda] = useState(initialSelection?.folio ?? '');
  const [cargando, setCargando] = useState(true);
  const [totalRegistros, setTotalRegistros] = useState(0);
  const [canIssueKit, setCanIssueKit] = useState(false);
  const [loadError, setLoadError] = useState('');
  const loadGeneration = React.useRef(0);

  const [vistaActual, setVistaActual] = useState<'pendientes' | 'entregados'>(initialSelection?.delivered ? 'entregados' : 'pendientes');

  const [paginaActual, setPaginaActual] = useState(1);
  const itemsPorPagina = 25;
  const changeQuery = (query: string) => {
    if (query !== busqueda || paginaActual !== 1) {
      loadGeneration.current++;
      setCargando(true);
    }
    setBusqueda(query);
    setPaginaActual(1);
    setDeliveryNotice('');
    setAcknowledgment(null);
  };
  const changeView = (view: typeof vistaActual) => {
    if (view !== vistaActual || paginaActual !== 1) {
      loadGeneration.current++;
      setCargando(true);
    }
    setVistaActual(view);
    setPaginaActual(1);
    setDeliveryNotice('');
    setAcknowledgment(null);
  };
  const changePage = (page: number) => {
    if (page !== paginaActual) {
      loadGeneration.current++;
      setCargando(true);
    }
    setPaginaActual(page);
  };


  const [modalEntrega, setModalEntrega] = useState<Registration | null>(null);
  const [custodyTarget, setCustodyTarget] = useState<{ row: Registration; revoke?: boolean } | null>(null);
  const [pendingCounts, setPendingCounts] = useState<{ eligible:number; review:number } | null>(null);
  const [fotoArchivo, setFotoArchivo] = useState<Promise<File | Error> | null>(null);
  const [fotoPreview, setFotoPreview] = useState<string | null>(null);
  const [procesando, setProcesando] = useState(false);
  const submittingDelivery = useRef(false);
  const [acknowledgment, setAcknowledgment] = useState<{ registration: string; request: string } | null>(null);
  const [deliveryError, setDeliveryError] = useState('');
  const [deliveryNotice, setDeliveryNotice] = useState('');
  const [recoveryBusy, setRecoveryBusy] = useState<string | null>(null);
  const deliveryDialog = useRef<HTMLDialogElement>(null);
  const evidenceDialog = useRef<HTMLDialogElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const kitSearch = useRef<HTMLInputElement>(null);
  const restoreSearch = useRef(false);
  useEffect(() => {
    if (initialSelection && isMounted) kitSearch.current?.focus();
  }, [initialSelection, isMounted]);

  const [modalEvidencia, setModalEvidencia] = useState<string | null>(null);

  const [holdTarget, setHoldTarget] = useState<{ id: string; folio: string; legalHold: boolean } | null>(null);
  const [evidenceBusy, setEvidenceBusy] = useState<string | null>(null);
  const [stationFeedback, setStationFeedback] = useState<{text: string; error: boolean} | null>(null);
  const exportController = useRef<AbortController | null>(null);
  const [packing, setPacking] = useState<ReturnType<typeof countOutstandingKits> | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsId = React.useId();
  const [exporting, setExporting] = useState(false);
  useEffect(() => () => exportController.current?.abort(), []);
  const isManager = userRole === 'Administrador';
  useEffect(() => () => { if (fotoPreview) URL.revokeObjectURL(fotoPreview); }, [fotoPreview]);
  useEffect(() => () => { if (modalEvidencia) URL.revokeObjectURL(modalEvidencia); }, [modalEvidencia]);
  useEffect(() => {
    if (modalEntrega && deliveryDialog.current && !deliveryDialog.current.open) deliveryDialog.current.showModal();
  }, [modalEntrega]);
  useEffect(() => {
    if (modalEvidencia && evidenceDialog.current && !evidenceDialog.current.open) evidenceDialog.current.showModal();
  }, [modalEvidencia]);
  const abrirEvidencia = async (registration: string) => {
    if (evidenceBusy) return;
    setEvidenceBusy(registration);
    try { setModalEvidencia(await evidenceBlob(registration)); }
    catch (error) { setStationFeedback({text: error instanceof Error ? error.message : 'Evidencia no disponible.', error: true}); }
    finally { setEvidenceBusy(null); }
  };
  const consultarRetencion = async (registration: Registration) => {
    if (evidenceBusy) return;
    setEvidenceBusy(registration.id);
    try {
      const evidence = await evidenceReference(registration.id);
      setHoldTarget({id:evidence.id,folio:registration.folio_asignado,legalHold:evidence.legal_hold === true});
    } catch (error) { setStationFeedback({text: error instanceof Error ? error.message : 'No se pudo cambiar la retención.', error: true}); }
    finally { setEvidenceBusy(null); }
  };

  const cargarDatos = useCallback(async (signal?: AbortSignal) => {
    const generation = ++loadGeneration.current;
    setCargando(true); setLoadError('');
    if (!selectedEvent) { setInscripciones([]); setTotalRegistros(0); setPendingCounts(null); setCargando(false); return; }
    const filter = vistaActual === 'pendientes' ? 'pending' : 'delivered';
    const request = busqueda.trim().startsWith('ACTV1|')
      ? supabase.rpc('actv_operations_roster_scan', { p_event_id: selectedEvent, p_query: busqueda.trim(), p_filter: filter })
      : supabase.rpc('actv_operations_roster', {
          p_event_id: selectedEvent, p_query: busqueda.trim(), p_offset: (paginaActual - 1) * itemsPorPagina,
          p_limit: itemsPorPagina, p_filter: filter,
        });
    const { data, error } = await (signal ? request.abortSignal(signal) : request);
    if (signal?.aborted || generation !== loadGeneration.current) return;
    if (error || !data?.can_sell) { setInscripciones([]); setTotalRegistros(0); setPendingCounts(null); setLoadError(error?.message || 'Sin acceso actual a la entrega de kits.'); }
    else {
      const lastPage = Math.max(1, Math.ceil(data.total / itemsPorPagina));
      if (paginaActual > lastPage) {
        // Confirming the last kit on this page can remove that page.
        setPaginaActual(lastPage);
        return;
      }
      setCanIssueKit(data.can_issue_kit === true);
      setInscripciones(data.rows as Registration[]);
      setTotalRegistros(data.total);
      setPendingCounts(typeof data.stats?.kit_pending_eligible==='number' && typeof data.stats?.kit_pending_review==='number' ? { eligible:data.stats.kit_pending_eligible, review:data.stats.kit_pending_review } : null);
    }
    setCargando(false);
  }, [selectedEvent, busqueda, paginaActual, vistaActual, setPendingCounts]);
  useEffect(() => {
    const request = new AbortController();
    const delay = busqueda.trim() && !busqueda.trim().startsWith('ACTV1|') ? 120 : 0;
    const timer = setTimeout(() => { void cargarDatos(request.signal); }, delay);
    return () => { clearTimeout(timer); request.abort(); };
  }, [cargarDatos, busqueda]);

  const handleCapturaFoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      // Prepare the selected file while the operator reviews the preview.
      setFotoArchivo(comprimirImagen(file).catch(() => new Error('No se pudo preparar la foto. Vuelve a tomarla.')));
      setFotoPreview(URL.createObjectURL(file));
      setDeliveryError('');
    }
  };

  const confirmarEntrega = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalEntrega || submittingDelivery.current) return;
    if (modalEntrega.kit_pickup_allowed !== true) {
      setDeliveryError('El acceso de este folio no está vigente. Revisa su estado antes de entregar el kit.');
      return;
    }
    setDeliveryError('');
    const started = performance.now();
    submittingDelivery.current = true;
    setProcesando(true);

    try {
      const recovered = await recoverKitHandover(modalEntrega.id);
      let request = recovered;
      if (!request) {
        if (!fotoArchivo) {
          setDeliveryError('No hay una entrega recuperable con foto guardada. Si el kit aún no se ha entregado, toma una foto para registrar la entrega. Si tienes dudas, consulta al encargado.');
          return;
        }
        const fotoOptimizada = await fotoArchivo;
        if (fotoOptimizada instanceof Error) throw fotoOptimizada;
        request = await handoverKit(modalEntrega.id, fotoOptimizada);
      }
      setAcknowledgment({ registration: modalEntrega.id, request });
      measureOperation('kit-confirmed', started);
      setDeliveryNotice(recovered
        ? 'Registro recuperado · Folio ' + modalEntrega.folio_asignado + '. Confirma con el encargado si se entregó físicamente antes de entregar otro kit.'
        : 'Entrega registrada · Folio ' + modalEntrega.folio_asignado + '. Verifica que el kit no se haya entregado antes.');
      restoreSearch.current = true;
      deliveryDialog.current?.close();
      // Finalization succeeded. A failed refresh must never be presented
      // as an uncertain handover or invite a second attempt.
      if (vistaActual === 'pendientes') {
        setInscripciones(previous => previous.filter(row => row.id !== modalEntrega.id));
        setPendingCounts(null);
      }
      const refresh = cargarDatos();
      const generation = loadGeneration.current;
      void refresh.catch(() => {
        if (generation !== loadGeneration.current) return;
        setLoadError('Entrega registrada. Vuelve a consultar la lista para actualizar los totales.');
        setCargando(false);
      });
    } catch (error) {
      measureOperation('kit-confirmed', started, false);
      const message = error instanceof Error ? error.message : String(error);
      setDeliveryError('No se pudo confirmar el registro. No entregues otro kit hasta consultar el estado. ' + message);
    } finally {
      submittingDelivery.current = false;
      setProcesando(false);
    }
  };

  const recoverDelivered = async (registration: Registration) => {
    if (recoveryBusy) return;
    setRecoveryBusy(registration.id);
    setDeliveryNotice('');
    setAcknowledgment(null);
    setStationFeedback(null);
    try {
      const recovered = await recoverKitHandover(registration.id);
      if (recovered) setAcknowledgment({ registration: registration.id, request: recovered });
      setDeliveryNotice((recovered ? 'Registro recuperado' : 'El historial ya registra una entrega') + ' · Folio ' + registration.folio_asignado + '. Confirma con el encargado si se entregó físicamente antes de entregar otro kit.');
    } catch (error) {
      setStationFeedback({text: 'No repitas la entrega. ' + (error instanceof Error ? error.message : 'Consulta el folio con el encargado.'),error:true});
    } finally { setRecoveryBusy(null); }
  };

  const cerrarModal = () => {
    setModalEntrega(null);
    setFotoArchivo(null);
    setFotoPreview(null);
    setDeliveryError('');
    if (restoreSearch.current) {
      restoreSearch.current = false;
      kitSearch.current?.focus();
      kitSearch.current?.select();
    }
  };

  const totalPaginas = Math.max(1, Math.ceil(totalRegistros / itemsPorPagina));
  const indexUltimoItem = paginaActual * itemsPorPagina;
  const indexPrimerItem = indexUltimoItem - itemsPorPagina;
  const exportDeliveries = async (format: 'csv' | 'xml' | 'packing') => {
    if (exportController.current) return;
    const controller = new AbortController();
    exportController.current = controller;
    setExporting(true);
    const pending = vistaActual === 'pendientes';
    if (format === 'packing') setPacking(null);
    const requestedAt = new Date().toISOString();
    setStationFeedback({text: pending ? 'Consultando los kits pendientes…' : 'Preparando la exportación de entregas…', error: false});
    try {
      const exportados = await readExportSnapshot<Registration>({ p_kind: 'roster', p_event_id: selectedEvent,
        p_query: format === 'packing' ? '' : busqueda.trim(), p_filter: vistaActual === 'pendientes' ? 'pending' : 'delivered' }, controller.signal);
      if (controller.signal.aborted) return;
      if (format === 'packing') {
        setPacking(countOutstandingKits(exportados));
        setStationFeedback({ text: '', error: false });
        return;
      }
      const fields = pending
        ? ['Folio', 'Corredor', 'Evento', 'Talla', 'Paquete', 'Entrega autorizada', 'Fecha de consulta UTC']
        : ['Folio', 'Corredor', 'Evento', 'Talla', 'Paquete', 'Estado', 'Evidencia privada'];
      const rows = pending ? exportados.map(i => [
        i.folio_asignado, `${i.atletas?.nombre || ''} ${i.atletas?.apellido || ''}`, i.eventos?.nombre_carrera || '',
        i.atletas?.talla_playera || '', i.paquete_comprado || '', i.kit_pickup_allowed === true ? 'Autorizada' : 'Por revisar', requestedAt,
      ]) : exportados.map(i => [
        i.folio_asignado, `${i.atletas?.nombre || ''} ${i.atletas?.apellido || ''}`, i.eventos?.nombre_carrera || '',
        i.atletas?.talla_playera || '', i.paquete_comprado || '', i.kit_entregado ? 'Entregado' : 'Pendiente',
        kitEvidenceStatus(i).label,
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
      link.href = url;
      link.download = pending ? `Kits_Pendientes_ACTV_${selectedEvent}_${Date.now()}.csv` : `Reporte_Entregas_ACTV.${format}`;
      document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
      setStationFeedback({text: pending ? `${rows.length} inscripciones pendientes incluidas. Revisa el acceso vigente antes de cada entrega.` : `${rows.length} entregas incluidas en el archivo.`, error: false});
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
      <div className={`${station.kitSearchPanel} ${counter.kitSearch}`}>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,28rem)_minmax(0,16rem)]">
          <div className="grid gap-1 text-sm font-semibold"><label htmlFor="kit-lookup">Buscar inscripción</label>
            <input id="kit-lookup" aria-label="Folio, nombre o teléfono para entrega de kit" ref={kitSearch} type="search" className="actv-control" disabled={exporting} placeholder="QR, folio, nombre o teléfono"
              maxLength={120} value={busqueda} onChange={e => changeQuery(e.target.value)}/>
            {busqueda && <button type="button" disabled={exporting || procesando || Boolean(acknowledgment)} data-actv-command="text"
              onClick={() => { changeQuery(''); kitSearch.current?.focus(); }}>Buscar otro atleta</button>}
          </div>
          {!eventId && <label className="grid gap-1 text-sm font-semibold">Carrera para entrega de kits
            <select className="actv-control" value={selectedEvent} onChange={e => onSelectEvent(e.target.value)}>
              <option value="">Selecciona una carrera</option>
              {eventos.map(ev => <option key={ev.id} value={ev.id}>{ev.nombre_carrera}</option>)}
            </select>
          </label>}
        </div>

        {/* BOTONES DE VISTA (PENDIENTES VS ENTREGADOS) */}
        <div className={station.kitToolbar}>
          <fieldset className={station.kitFilters} disabled={exporting}>
            <legend className="sr-only">Estado de entrega</legend>
            <label className="actv-choice"><input type="radio" name="kit-view" value="pending" checked={vistaActual === 'pendientes'}
              onChange={() => changeView('pendientes')}/><span>Kits pendientes</span></label>
            <label className="actv-choice"><input type="radio" name="kit-view" value="delivered" checked={vistaActual === 'entregados'}
              onChange={() => changeView('entregados')}/><span>Historial de entregas</span></label>
          </fieldset>

          <button type="button" className={station.kitToolsToggle} aria-expanded={toolsOpen}
            aria-controls={toolsId} onClick={() => setToolsOpen(open => !open)}>Más opciones</button>
          <div id={toolsId} className={station.kitTools} data-expanded={toolsOpen}>
            <button data-actv-command="text" type="button" disabled={cargando} onClick={() => void cargarDatos()}>
              <RefreshCw size={17} aria-hidden="true" /> Actualizar
            </button>
            {vistaActual === 'pendientes' && (userRole === 'Administrador' || userRole === 'Moderador') && (
              <div className="flex flex-wrap gap-2">
                <button data-actv-command="secondary" type="button" disabled={exporting || cargando || Boolean(loadError)}
                  onClick={() => void exportDeliveries('packing')}><Package size={16} aria-hidden="true"/> Preparar por talla</button>
                <button data-actv-command="text" type="button" disabled={exporting || cargando || Boolean(loadError)} aria-label="Lista de kits pendientes" onClick={() => void exportDeliveries('csv')}>
                  <Download size={16} aria-hidden="true"/> Descargar lista
                </button>
              </div>
            )}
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
            {isManager && onOpenMaintenance && <button data-actv-command="text" type="button" onClick={onOpenMaintenance}><ShieldAlert size={17} aria-hidden="true" /> Conservación de fotos</button>}
          </div>
        </div>
      </div>

      {packing && <OperationsDialog label="Kits pendientes por talla" icon={Package} closeLabel="Cerrar conteo" onDismiss={() => setPacking(null)}>
        <p className="mb-3" role="status"><strong>{packing.authorized} autorizados</strong> · {packing.review} por revisar</p>
        {packing.rows.length ? <table className="w-full text-sm tabular-nums">
          <caption className="sr-only">Kits pendientes de toda la carrera</caption>
          <thead><tr>{['Paquete', 'Talla', 'Listos', 'Revisar'].map(label =>
            <th key={label} scope="col" className="text-left py-2">{label}</th>)}</tr></thead>
          <tbody>{packing.rows.map(row => <tr className="border-t" key={JSON.stringify([row.packageName,row.size])}>
            <th className="text-left font-medium py-3 [overflow-wrap:anywhere]" scope="row">{row.packageName}</th>
            <td className="pr-2">{row.size}</td><td className="font-bold">{row.authorized}</td><td>{row.review}</td>
          </tr>)}</tbody>
        </table> : <p>Ya no hay kits pendientes.</p>}
        <p className="mt-3 text-sm">Toda la carrera · Verifica el folio antes de entregar.</p>
      </OperationsDialog>}
      {busqueda.trim() && !busqueda.startsWith('ACTV1|') && <p className={counter.kitNotice}>Comprueba el nombre y la carrera si usas un folio manual o antiguo.</p>}
      {vistaActual === 'entregados' && <p className={counter.kitNotice}>Si una entrega quedó interrumpida, confirma con el encargado si el kit se entregó físicamente antes de repetirla.</p>}
      {loadError && <p role="alert" className="rounded bg-amber-50 p-4 text-amber-900">{loadError}</p>}
      <div className={deliveryNotice ? 'actv-feedback rounded-lg bg-green-50 p-3 text-green-900' : 'sr-only'}>
        <p role="status" className="font-semibold">{deliveryNotice}</p>
        {deliveryNotice && acknowledgment && userId && <button data-actv-command="secondary" type="button" className="mt-2" onClick={() => {
          try {
            acknowledgeKitHandover(userId, acknowledgment.registration, acknowledgment.request);
            setAcknowledgment(null);
            kitSearch.current?.focus();
            kitSearch.current?.select();
          } catch {
            setStationFeedback({ text: 'No se pudo guardar la confirmación local. Puedes consultar el folio nuevamente.', error: true });
          }
        }}>Entendido</button>}
      </div>
      {cargando ? (
        <p role="status" className="px-4 py-6 text-slate-700">Consultando kits…</p>
      ) : (
        <>
          {!loadError && <div className={counter.kitCount} role="status">{totalRegistros} {vistaActual === 'pendientes' ? (totalRegistros === 1 ? 'inscripción sin entrega' : 'inscripciones sin entrega') : (totalRegistros === 1 ? 'entrega registrada' : 'entregas registradas')}{busqueda.trim() && ' · Resultados de búsqueda'}{vistaActual==='pendientes' && !busqueda.trim() && pendingCounts && <span className="block mt-1 text-sm">{pendingCounts.eligible} con entrega autorizada · {pendingCounts.review} por revisar</span>}</div>}
          <div className={station.kitQueue} aria-label="Kits de la carrera">
            {inscripciones.length > 0 && <div className={station.kitQueueHead} aria-hidden="true"><span>Folio</span><span>Participante</span><span>Kit y talla</span><span>Estado</span><span>Acción</span></div>}
            <ul className={station.kitQueueList}>
              {inscripciones.map(i => <li key={i.id} className={station.kitQueueRow} data-review={!i.kit_entregado && i.kit_pickup_allowed !== true || undefined}>
                <div className={station.kitFolio}><span>{i.folio_asignado}</span></div>
                <div className={station.kitParticipant}>
                  <strong>{[i.atletas?.nombre, i.atletas?.apellido].filter(Boolean).join(' ') || 'Nombre no registrado'}</strong>
                  {!eventId && <p><Calendar size={14} aria-hidden="true" />{i.eventos?.nombre_carrera}</p>}
                  {i.actv_eligible == null && <p>Registro histórico · pago sin validar en ACTV</p>}
                </div>
                <div className={station.kitPackage}><span>{i.paquete_comprado || 'Paquete no registrado'}</span><strong>Talla {i.atletas?.talla_playera ?? 'No registrada'}</strong></div>
                <div className={station.kitQueueStatus} data-kit-state={i.kit_entregado ? 'delivered' : i.kit_pickup_allowed === true ? 'pending' : 'review'}>
                  {i.kit_entregado ? <><CheckCircle size={17} aria-hidden="true" /> Entregado</> : i.kit_pickup_allowed !== true ? <><ShieldAlert size={17} aria-hidden="true" /> Revisar pago</> : <><Clock3 size={17} aria-hidden="true" /> Pendiente</>}
                </div>
                <div className={station.kitQueueActions}>
                  {!i.kit_entregado && !canIssueKit && <p>Administración debe autorizar la entrega de kits para esta carrera.</p>}
                  {!i.kit_entregado && canIssueKit && i.kit_pickup_allowed !== true && <p>Entrega bloqueada. Consulta con administración antes de entregar el kit.</p>}
                  {!i.kit_entregado && !canIssueKit ? null : !i.kit_entregado && i.kit_pickup_allowed !== true && onReviewFolio ? <button data-actv-command="secondary" type="button" onClick={() => onReviewFolio(i.folio_asignado)}>Consultar folio</button> : !i.kit_entregado ? <button data-actv-command="primary" type="button" disabled={i.kit_pickup_allowed !== true} onClick={() => setModalEntrega(i)}>
                    <Package size={18} aria-hidden="true" /> Entregar Kit
                  </button> : <>
                    {isManager && kitEvidenceStatus(i).available ? <button data-actv-command="secondary" type="button" disabled={evidenceBusy !== null} onClick={() => void abrirEvidencia(i.id)}>
                      <Eye size={18} aria-hidden="true" /> {evidenceBusy === i.id ? 'Consultando…' : 'Ver Evidencia'}
                    </button> : <p className={station.kitEvidenceStatus} data-evidence-state={kitEvidenceStatus(i).status}>{!isManager ? 'Evidencia reservada a administración' : i.kit_exception ? 'Entrega excepcional · Sin foto' : kitEvidenceStatus(i).label}</p>}
                  </>}
                  {i.kit_entregado && isMounted && userId && hasPendingKitHandover(userId, i.id) && <button data-actv-command="secondary" type="button" disabled={recoveryBusy !== null} onClick={() => void recoverDelivered(i)}>
                    {recoveryBusy === i.id ? 'Consultando…' : 'Recuperar intento anterior'}
                  </button>}
                  {(i.kit_entregado || !canIssueKit || i.kit_pickup_allowed === true) && onReviewFolio && <button data-actv-command="text" type="button" onClick={() => onReviewFolio(i.folio_asignado)}>Consultar folio</button>}
                  {isManager && (i.kit_entregado || i.kit_pickup_allowed === true || i.kit_legacy_review_allowed === true || i.kit_legacy_approved || kitEvidenceStatus(i).available) && (
                    <details data-console-disclosure>
                      <summary data-actv-disclosure aria-label={`Más opciones · folio ${i.folio_asignado}`}>Más opciones</summary>
                      {(i.kit_entregado || i.kit_pickup_allowed === true || i.kit_legacy_review_allowed === true) && (
                        <button data-actv-command="text" type="button" disabled={cargando || evidenceBusy !== null} onClick={() => setCustodyTarget({ row: i })}>
                          {i.kit_entregado ? 'Corregir entrega' : i.kit_legacy_review_allowed && !i.kit_legacy_approved ? 'Autorizar folio histórico' : 'Entrega excepcional'}
                        </button>
                      )}
                      {!i.kit_entregado && i.kit_legacy_approved && <button data-actv-command="text" type="button" disabled={cargando || evidenceBusy !== null} onClick={() => setCustodyTarget({ row: i, revoke: true })}>Revocar autorización histórica</button>}
                      {kitEvidenceStatus(i).available && <button data-actv-command="text" type="button" disabled={evidenceBusy !== null} onClick={() => void consultarRetencion(i)}>Retención legal</button>}
                    </details>
                  )}
                </div>
              </li>)}
            </ul>
            {inscripciones.length === 0 && !loadError && <div className={station.kitQueueEmpty}>
              <p>{busqueda.trim() ? 'No encontramos un kit con ese folio o nombre en esta vista.' : vistaActual === 'pendientes' ? 'No hay kits pendientes.' : 'Todavía no hay entregas registradas.'}</p>
              {busqueda.trim() && <button data-actv-command="secondary" type="button" onClick={() => changeView(vistaActual === 'pendientes' ? 'entregados' : 'pendientes')}>{vistaActual === 'pendientes' ? 'Buscar en kits entregados' : 'Buscar en kits pendientes'}</button>}
            </div>}
          </div>

          {/* PAGINACIÓN */}
          {totalRegistros > itemsPorPagina && (
            <div className={counter.kitPager}>
              <p>
                {indexPrimerItem + 1}–{Math.min(indexUltimoItem, totalRegistros)} de {totalRegistros} registros
              </p>
              <div className="flex gap-2">
                <button data-actv-command="text" aria-label="Página anterior"
                  onClick={() => changePage(Math.max(paginaActual - 1, 1))}
                  disabled={paginaActual === 1}
                >
                  <ChevronLeft className="w-4 h-4 md:mr-1" /> <span className="hidden md:inline">Anterior</span>
                </button>
                <div className={counter.kitPageNumber}>
                  {paginaActual} de {totalPaginas}
                </div>
                <button data-actv-command="text" aria-label="Página siguiente"
                  onClick={() => changePage(Math.min(paginaActual + 1, totalPaginas))}
                  disabled={paginaActual === totalPaginas}
                >
                  <span className="hidden md:inline">Siguiente</span> <ChevronRight className="w-4 h-4 md:ml-1" />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {isManager && custodyTarget && <KitCustodyCorrection row={custodyTarget.row} revoke={custodyTarget.revoke} eventId={selectedEvent} onDismiss={()=>setCustodyTarget(null)} onSaved={()=>{setCustodyTarget(null);setDeliveryNotice('Corrección del kit registrada.');void cargarDatos();}}/>}
      {isManager && holdTarget && <OperationsConfirm label="Retención legal" description={holdTarget.legalHold ? `El folio ${holdTarget.folio} tiene retención legal. Retirarla permite aplicar la política de eliminación vigente.` : `La foto del folio ${holdTarget.folio} quedará protegida de la eliminación automática.`}
        action={holdTarget.legalHold ? 'Retirar retención' : 'Activar retención'} onDismiss={()=>setHoldTarget(null)} onConfirm={async()=>{
          const {error}=await supabase.rpc('actv_evidence_hold',{p_evidence:holdTarget.id,p_hold:!holdTarget.legalHold});
          if(error) throw new Error(error.message);
          setStationFeedback({text:holdTarget.legalHold?'Retención legal retirada.':'Retención legal activada.',error:false});
        }} />}

      {/* MODAL DE CONFIRMACIÓN DE ENTREGA */}
      {isMounted && modalEntrega && createPortal(
        <dialog ref={deliveryDialog} data-actv-december data-actv-window data-console-dialog="kit" aria-labelledby="kit-delivery-title" onClose={cerrarModal}
          onCancel={event => { if (procesando) event.preventDefault(); }}
          className="actv-reveal m-auto max-h-[90vh] w-[calc(100%_-_2rem)] max-w-md overflow-auto rounded-2xl bg-white backdrop:bg-slate-900/60">
          <header data-console-dialog-heading><div data-console-dialog-title><Package size={23} aria-hidden="true" /><div><h3 id="kit-delivery-title">Entrega de kit</h3><p>Folio <strong className="tabular-nums">{modalEntrega.folio_asignado}</strong></p></div></div><button data-actv-command="secondary" data-console-dialog-close type="button" aria-label="Cerrar entrega de kit" disabled={procesando} onClick={() => deliveryDialog.current?.close()}><X size={18} aria-hidden="true" /> Cerrar</button></header>
          <div data-console-dialog-body>

            <div className="mb-4 rounded-xl border border-[var(--actv-surface-border,#c9c7d1)] bg-[var(--actv-paper)] p-4">
              <p className="text-lg font-semibold text-slate-900">{[modalEntrega.atletas?.nombre, modalEntrega.atletas?.apellido].filter(Boolean).join(' ') || 'Nombre no registrado'}</p>
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-700">
                <span>Talla <strong className="text-slate-900">{modalEntrega.atletas?.talla_playera ?? 'No registrada'}</strong></span>
                <span>Paquete <strong className="text-slate-900">{modalEntrega.paquete_comprado ?? 'No registrado'}</strong></span>
              </div>
            </div>

            <form onSubmit={confirmarEntrega} aria-busy={procesando}>
              <div className="mb-5">
                <p className="mb-2 font-semibold text-slate-900">Fotografía de evidencia</p>
                <p className="mb-3 text-sm text-slate-600">Verifica la talla, toma la foto y espera la confirmación del registro. Si la operación anterior quedó interrumpida, recupera el registro primero.</p>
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
                {procesando ? 'Consultando la entrega…' : fotoArchivo ? 'Registrar entrega' : 'Recuperar una entrega anterior'}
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
