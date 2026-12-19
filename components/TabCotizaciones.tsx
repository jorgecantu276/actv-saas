'use client';


import { useClientReady } from '../lib/use-client-ready';
import type { Client, Service, Quote, StaffScreenProps } from '../lib/legacy-types';
import type { QuoteRequest } from '../lib/quote-request';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import OperationsDialog, { OperationsConfirm } from './OperationsDialog';
import QuoteFollowupDialog, { quoteStateLabel, quoteStates } from './QuoteFollowupDialog';
import { supabase } from '../lib/supabase';
import { createStaffRecord, hasPendingStaffCreation, recoverStaffCreation, type StaffCreation } from '../lib/staff-record-create';
import { calculateQuoteMoney } from '../lib/quote-money';
import { whatsappNumber } from '../lib/actv-whatsapp-number';
import { FileText, Users, Briefcase, PlusCircle, Calculator, Percent, Printer, Mail, Phone, Calendar, Edit, Trash2, Search, MessageCircle, ChevronLeft, ChevronRight, ChevronDown, ArrowUpDown } from 'lucide-react';

function describeQuoteDiscount(quote: Quote) {
  const amount = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', currencyDisplay: 'code' }).format(Number(quote.descuento));
  if (quote.descuento_valor == null) return amount;
  const rate = Number(quote.descuento_valor).toLocaleString('es-MX', { maximumFractionDigits: 2 });
  if (quote.tipo_descuento === 'Porcentaje') return `${rate}% · ${amount}`;
  if (quote.tipo_descuento === 'Por Atleta') return `${rate} MXN por atleta · ${amount}`;
  return amount;
}

// The complete but small selection lists are read in bounded pages. Quote
// history and incoming requests use their own server-side filtered pages.
async function readCatalog<T>(table: 'clientes' | 'servicios', sort: string, ascending: boolean) {
  const rows: T[] = [];
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await supabase.from(table).select('*').order(sort, { ascending }).order('id').range(offset, offset + 99);
    if (error || !Array.isArray(data)) return { data: null, error: true };
    rows.push(...data as T[]);
    if (data.length < 100) return { data: rows, error: false };
  }
}

export default function TabCotizaciones({ userRole }: Pick<StaffScreenProps, 'userRole'>) {
  const isMounted = useClientReady();

  const [clientes, setClientes] = useState<Client[]>([]);
  const [servicios, setServicios] = useState<Service[]>([]);
  const [cotizaciones, setCotizaciones] = useState<Quote[]>([]);
  const [quoteHistoryTotal, setQuoteHistoryTotal] = useState(0);
  const [followupQuote, setFollowupQuote] = useState<Quote | null>(null);
  const [quoteState, setQuoteState] = useState('');
  const [quoteHistoryLoading, setQuoteHistoryLoading] = useState(true);
  const [quoteHistoryError, setQuoteHistoryError] = useState(false);
  const [quoteRequests, setQuoteRequests] = useState<QuoteRequest[]>([]);
  const [quoteRequestTotal, setQuoteRequestTotal] = useState(0);
  const [quoteRequestsError, setQuoteRequestsError] = useState(false);
  const [quoteRequestsLoading, setQuoteRequestsLoading] = useState(true);
  const [quoteQuery, setQuoteQuery] = useState('');
  const [quoteOffset, setQuoteOffset] = useState(0);
  const [quoteArchived, setQuoteArchived] = useState(false);
  const [quoteReload, setQuoteReload] = useState(0);
  const quotePageSize = 15;
  const [requestAction, setRequestAction] = useState<QuoteRequest | null>(null);
  const [archiveReason, setArchiveReason] = useState('');
  const [archiveError, setArchiveError] = useState('');
  const [archiving, setArchiving] = useState(false);
  const [selectedRequest, setSelectedRequest] = useState<QuoteRequest | null>(null);
  const [requestClientId, setRequestClientId] = useState('');
  const [loadError, setLoadError] = useState(false);
  const clientCreation = useRef<StaffCreation | null>(null);
  const [clientPending, setClientPending] = useState(false);
  const [pendingRecovery, setPendingRecovery] = useState(false);
  const [checkingRecovery, setCheckingRecovery] = useState(false);
  const serviceCreation = useRef<StaffCreation | null>(null);
  const quoteCreation = useRef<StaffCreation | null>(null);

  const [showModalCliente, setShowModalCliente] = useState(false);
  const [showModalServicio, setShowModalServicio] = useState(false);
  const [showModalCotizacion, setShowModalCotizacion] = useState(false);

  const [cotizacionParaImprimir, setCotizacionParaImprimir] = useState<Quote | null>(null);
  const [tipoImpresion, setTipoImpresion] = useState<'carta' | 'ticket' | null>(null);

  const [editandoServicio, setEditandoServicio] = useState<Service | null>(null);
  const [formEditServicio, setFormEditServicio] = useState({ nombre: '', precio_unitario: '', tipo_cobro: 'Fijo' });

  const [formCliente, setFormCliente] = useState({ nombre_completo: '', empresa_o_club: '', telefono: '', email: '' });
  const [formServicio, setFormServicio] = useState({ nombre: '', precio_unitario: '', tipo_cobro: 'Fijo' });
  const [formCotizacion, setFormCotizacion] = useState({
    cliente_id: '', nombre_evento: '', fecha_evento: '', asistentes_esperados: 0, descuento: 0, tipo_descuento: 'Fijo'
  });
  const [serviciosSeleccionados, setServiciosSeleccionados] = useState<string[]>([]);
  const [guardando, setGuardando] = useState(false);
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');

  const [preciosCustom, setPreciosCustom] = useState<Record<string, string | number>>({});

  const [busquedaCotizacion, setBusquedaCotizacion] = useState('');
  const [ordenCotizacion, setOrdenCotizacion] = useState('reciente');

  const [paginaActual, setPaginaActual] = useState(1);
  const cotizacionesPorPagina = 25;
  const cambiarBusquedaCotizacion = (value: string) => { setQuoteHistoryLoading(true); setBusquedaCotizacion(value); setPaginaActual(1); };
  const cambiarOrdenCotizacion = (value: string) => { setQuoteHistoryLoading(true); setOrdenCotizacion(value); setPaginaActual(1); };


  const consultarDatosB2B = useCallback(() => Promise.all([
    readCatalog<Client>('clientes', 'created_at', false),
    readCatalog<Service>('servicios', 'nombre', true),
  ]), []);
  const aplicarDatosB2B = useCallback(([resClientes, resServicios]: Awaited<ReturnType<typeof consultarDatosB2B>>) => {
    setLoadError(Boolean(resClientes.error || resServicios.error));
    if (resClientes.data) setClientes(resClientes.data);
    if (resServicios.data) setServicios(resServicios.data);
  }, []);
  const cargarDatosB2B = async () => {
    aplicarDatosB2B(await consultarDatosB2B());
    setQuoteReload(value => value + 1);
  };
  const recoverPriorCreates = useCallback(async () => {
    if (userRole !== 'Administrador') return;
    setCheckingRecovery(true);
    try {
      const results = await Promise.all([
        recoverStaffCreation('clientes', clientCreation),
        recoverStaffCreation('servicios', serviceCreation),
        recoverStaffCreation('cotizaciones', quoteCreation),
      ]);
      setPendingRecovery(results.includes('pending'));
      setClientPending(Boolean(clientCreation.current));
      if (results.includes('saved')) {
        setNotice('Se confirmó un guardado anterior. Consulta los registros actualizados antes de generar otro.');
        aplicarDatosB2B(await consultarDatosB2B());
        setQuoteReload(value => value + 1);
      }
    } finally { setCheckingRecovery(false); }
  }, [userRole, consultarDatosB2B, aplicarDatosB2B]);
  useEffect(() => {
    if (userRole !== 'Administrador') return;
    let active = true;
    void hasPendingStaffCreation(['clientes', 'servicios', 'cotizaciones']).then(pending => {
      if (active && pending) setPendingRecovery(true);
    });
    return () => { active = false; };
  }, [userRole]);


  useEffect(() => {
    if (userRole !== 'Administrador') return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setQuoteRequestsLoading(true);
      setQuoteRequestsError(false);
      void (async () => {
        try {
          const { data, error } = await supabase.rpc('actv_quote_inbox', {
            p_offset: quoteOffset, p_limit: quotePageSize, p_query: quoteQuery.trim(), p_archived: quoteArchived,
          }).abortSignal(controller.signal);
          if (controller.signal.aborted) return;
          if (error || !Array.isArray(data?.rows) || !Number.isSafeInteger(Number(data?.total))) throw new Error('Inbox unavailable');
          const total = Number(data.total);
          if (quoteOffset > 0 && quoteOffset >= total) {
            setQuoteOffset(Math.max(0, Math.floor((total - 1) / quotePageSize) * quotePageSize));
            return;
          }
          setQuoteRequests(data.rows);
          setQuoteRequestTotal(total);
        } catch {
          if (!controller.signal.aborted) { setQuoteRequestsError(true); setQuoteRequests([]); }
        } finally {
          if (!controller.signal.aborted) setQuoteRequestsLoading(false);
        }
      })();
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [userRole, quoteOffset, quoteQuery, quoteArchived, quoteReload]);

  useEffect(() => {
    if (userRole !== 'Administrador') return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setQuoteHistoryLoading(true); setQuoteHistoryError(false);
      void (async () => {
        try {
          const { data, error } = await supabase.rpc('actv_quote_history', {
            p_offset: (paginaActual - 1) * cotizacionesPorPagina, p_limit: cotizacionesPorPagina,
            p_query: busquedaCotizacion.trim(), p_sort: ordenCotizacion, p_state: quoteState,
          }).abortSignal(controller.signal);
          if (controller.signal.aborted) return;
          if (error || !Array.isArray(data?.rows) || !Number.isSafeInteger(Number(data?.total))) throw new Error('History unavailable');
          const total = Number(data.total);
          const lastPage = Math.max(1, Math.ceil(total / cotizacionesPorPagina));
          if (paginaActual > lastPage) { setPaginaActual(lastPage); return; }
          setCotizaciones(data.rows); setQuoteHistoryTotal(total);
        } catch {
          if (!controller.signal.aborted) { setQuoteHistoryError(true); setCotizaciones([]); }
        } finally { if (!controller.signal.aborted) setQuoteHistoryLoading(false); }
      })();
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [userRole, paginaActual, busquedaCotizacion, ordenCotizacion, quoteState, quoteReload]);

  function updateInbox(query: string, archived: boolean, offset: number) {
    setQuoteRequestsLoading(true);
    setQuoteRequestsError(false);
    setQuoteQuery(query); setQuoteArchived(archived); setQuoteOffset(offset);
  }

  async function confirmRequestAction(event: React.FormEvent) {
    event.preventDefault();
    if (!requestAction || archiving) return;
    setArchiving(true); setArchiveError('');
    try {
      const { data, error } = await supabase.rpc('actv_set_quote_request_archived', {
        p_id: requestAction.id, p_archived: !quoteArchived, p_reason: archiveReason.trim(),
      });
      if (error || data !== true) throw new Error('No se confirmó el cambio. Actualiza las solicitudes y vuelve a intentar.');
      setRequestAction(null);
      setNotice(quoteArchived ? 'Solicitud regresada a pendientes.' : 'Solicitud archivada. Puedes recuperarla en Archivadas.');
      setQuoteReload(value => value + 1);
    } catch (failure) {
      setArchiveError(failure instanceof Error ? failure.message : 'No se pudo actualizar la solicitud.');
    } finally { setArchiving(false); }
  }

  useEffect(() => {
    let active = true;
    void consultarDatosB2B().then(result => { if (active) aplicarDatosB2B(result); });
    return () => { active = false; };
  }, [consultarDatosB2B, aplicarDatosB2B]);


  function selectedQuoteLines() {
    return serviciosSeleccionados.map(id => servicios.find(service => service.id === id))
      .filter((service): service is Service => service !== undefined)
      .map(service => ({
        id: service.id,
        nombre: service.nombre,
        tipo: service.tipo_cobro,
        precio_unitario: preciosCustom[service.id] ?? service.precio_unitario,
      }));
  }

  function quoteAmounts() {
    return calculateQuoteMoney(selectedQuoteLines(), formCotizacion.asistentes_esperados || 0,
      formCotizacion.tipo_descuento, formCotizacion.descuento);
  }

  let previewError = '';
  let preview: ReturnType<typeof calculateQuoteMoney> | null = null;
  try { preview = quoteAmounts(); }
  catch (error) { previewError = error instanceof Error ? error.message : 'Revisa los importes.'; }
  const { subtotal, iva, total, descuento: montoDescuentoCalculado } = preview ??
    { subtotal: 0, iva: 0, total: 0, descuento: 0 };
  const manejarImpresion = (cot: Quote, formato: 'carta' | 'ticket') => {
    setTipoImpresion(formato);
    setCotizacionParaImprimir(cot);
    setTimeout(() => {
      window.print();
    }, 500);
  };

  const enviarWhatsApp = (cot: Quote) => {
    const telefonoOriginal = cot.clientes?.telefono || '';
    const telefonoLimpio = whatsappNumber(telefonoOriginal);
    if (!telefonoLimpio) {
      setNotice('El cliente no tiene un número de WhatsApp válido. Verifica sus datos de contacto.');
      return;
    }

    const txtDesc = Number(cot.descuento) > 0 ? `\nDescuento: ${describeQuoteDiscount(cot)}` : '';

    const msj = `Hola ${cot.clientes?.nombre_completo || 'Cliente'}, le compartimos el resumen de su cotización de ACTV:\n\n*COT-${String(cot.folio).padStart(4, '0')}*\nEvento: ${cot.nombre_evento}\nAtletas Proyectados: ${cot.asistentes_esperados}\n${txtDesc}\n*Total Neto: $${parseFloat(String(cot.total)).toLocaleString('es-MX')} MXN*\n\nSi desea ver el documento completo en PDF, háganoslo saber. ¡Estamos a sus órdenes!\n\nactv.mx`;
    window.open(`https://wa.me/${telefonoLimpio}?text=${encodeURIComponent(msj)}`, '_blank', 'noopener,noreferrer');
  };

  function openRequestQuote(request: QuoteRequest, clientId: string) {
    setFormCotizacion({ cliente_id: clientId, nombre_evento: request.event_name, fecha_evento: request.event_date ?? '',
      asistentes_esperados: request.attendees, descuento: 0, tipo_descuento: 'Fijo' });
    setServiciosSeleccionados([]); setPreciosCustom({});
    setShowModalCotizacion(true);
  }

  function resumePendingCreation() {
    if (clientCreation.current) {
      setFormError('Confirma el guardado pendiente del cliente antes de iniciar otra solicitud.');
      setShowModalCliente(true);
      return true;
    }
    if (quoteCreation.current) {
      setFormError('Confirma el guardado pendiente de la cotización antes de preparar otra.');
      setShowModalCotizacion(true);
      return true;
    }
    return false;
  }

  function prepareRequest(request: QuoteRequest) {
    if (resumePendingCreation()) return;
    setFormError('');
    setSelectedRequest(request);
    setRequestClientId('');
    setFormCliente({ nombre_completo: request.name, empresa_o_club: request.company, telefono: request.phone, email: request.email });
    setShowModalCliente(true);
  }

  const contactMatches = selectedRequest ? clientes.filter(client => {
    const requestPhone = whatsappNumber(selectedRequest.phone);
    const clientPhone = whatsappNumber(client.telefono ?? '');
    const requestEmail = selectedRequest.email.trim().toLowerCase();
    return (requestPhone && clientPhone === requestPhone) || (requestEmail && client.email?.trim().toLowerCase() === requestEmail);
  }) : [];
  const matchingClientIds = new Set(contactMatches.map(client => client.id));
  function clientOption(client: Client) {
    return [client.nombre_completo, client.empresa_o_club, client.telefono, client.email].filter(Boolean).join(' · ');
  }

  function useRequestClient() {
    if (!selectedRequest || clientCreation.current || !clientes.some(client => client.id === requestClientId)) return;
    setShowModalCliente(false);
    setFormCliente({ nombre_completo: '', empresa_o_club: '', telefono: '', email: '' });
    setFormError('');
    openRequestQuote(selectedRequest, requestClientId);
  }

  const handleGuardarCliente = async (e: React.FormEvent) => {
    e.preventDefault();
    setGuardando(true);
    setFormError('');
    const { data, error } = await createStaffRecord<Client>('clientes', clientCreation, formCliente);
    setClientPending(Boolean(clientCreation.current));
    if (clientCreation.current) setPendingRecovery(true);
    if (error) setFormError(error);
    else {
      setShowModalCliente(false);
      setFormCliente({ nombre_completo: '', empresa_o_club: '', telefono: '', email: '' });
      await cargarDatosB2B();
      setNotice('El cliente ya está disponible para una cotización.');
      if (selectedRequest && data) openRequestQuote(selectedRequest, data.id);
    }
    setGuardando(false);
  };

  const handleGuardarServicio = async (e: React.FormEvent) => {
    e.preventDefault();
    setGuardando(true);
    setFormError('');
    const { error } = await createStaffRecord('servicios', serviceCreation, formServicio);
    if (serviceCreation.current) setPendingRecovery(true);
    if (error) setFormError(error);
    else {
      setShowModalServicio(false);
      setFormServicio({ nombre: '', precio_unitario: '', tipo_cobro: 'Fijo' });
      await cargarDatosB2B();
      setNotice('El servicio ya está disponible en el catálogo de cotizaciones.');
    }
    setGuardando(false);
  };

  const abrirEdicionServicio = (srv: Service) => {
    setFormError('');
    setEditandoServicio(srv);
    setFormEditServicio({ nombre: srv.nombre, precio_unitario: srv.precio_unitario, tipo_cobro: srv.tipo_cobro });
  };

  const handleActualizarServicio = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editandoServicio) return;
    setGuardando(true);
    setFormError('');
    const { data, error } = await supabase.from('servicios').update(formEditServicio).eq('id', editandoServicio.id).select('id').maybeSingle();
    if (error || !data) setFormError('No se confirmó el cambio. Actualiza el catálogo y revisa tus permisos.');
    else {
      setEditandoServicio(null);
      await cargarDatosB2B();
      setNotice('Servicio actualizado.');
    }
    setGuardando(false);
  };

  const [deleteService, setDeleteService] = useState<{id: string; nombre: string} | null>(null);
  const handleEliminarServicio = async (id: string) => {
    const { data, error } = await supabase.from('servicios').delete().eq('id', id).select('id').maybeSingle();
    if (error || !data) throw new Error('No se confirmó la eliminación. Actualiza el catálogo y revisa tus permisos.');
    await cargarDatosB2B();
  };

  const handleGuardarCotizacion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!preview || !Number.isSafeInteger(formCotizacion.asistentes_esperados) || formCotizacion.asistentes_esperados < 1) {
      setFormError(previewError || 'Indica los atletas proyectados.');
      return;
    }
    if (preview.lines.length !== serviciosSeleccionados.length || !preview.lines.length) {
      setFormError('Un servicio seleccionado ya no está disponible. Revisa la cotización.');
      return;
    }
    setGuardando(true);
    const nuevaCotizacion = {
      cliente_id: formCotizacion.cliente_id,
      nombre_evento: formCotizacion.nombre_evento,
      fecha_evento: formCotizacion.fecha_evento || null,
      asistentes_esperados: formCotizacion.asistentes_esperados,
      descuento: montoDescuentoCalculado,
      desglose_servicios: preview.lines,
      subtotal,
      iva,
      total
    };

    setFormError('');
    const { error } = await createStaffRecord('cotizaciones', quoteCreation, {
      ...nuevaCotizacion, tipo_descuento: formCotizacion.tipo_descuento,
      descuento_valor: preview.discountValue,
      ...(selectedRequest ? { quote_request_id: selectedRequest.id } : {}),
    }, selectedRequest ? undefined : nuevaCotizacion);
    if (quoteCreation.current) setPendingRecovery(true);
    if (!error) {
      setShowModalCotizacion(false);
      setFormCotizacion({ cliente_id: '', nombre_evento: '', fecha_evento: '', asistentes_esperados: 0, descuento: 0, tipo_descuento: 'Fijo' });
      setServiciosSeleccionados([]);
      setPreciosCustom({});
      setSelectedRequest(null);
      await cargarDatosB2B();
      setNotice('Cotización guardada.');
    } else {
      setFormError(error);
    }
    setGuardando(false);
  };

  const toggleServicio = (id: string) => {
    if (serviciosSeleccionados.includes(id)) {
      setServiciosSeleccionados(serviciosSeleccionados.filter(sId => sId !== id));
    } else {
      setServiciosSeleccionados([...serviciosSeleccionados, id]);
    }
  };

  const cerrarModalCotizacion = () => {
    setShowModalCotizacion(false);
    if (quoteCreation.current) return;
    if (selectedRequest) {
      setFormCotizacion({ cliente_id: '', nombre_evento: '', fecha_evento: '', asistentes_esperados: 0, descuento: 0, tipo_descuento: 'Fijo' });
      setServiciosSeleccionados([]);
      setPreciosCustom({});
    }
    setSelectedRequest(null);
  };

  const cerrarModalCliente = () => {
    setShowModalCliente(false);
    if (clientCreation.current) return;
    setSelectedRequest(null);
    setFormCliente({ nombre_completo: '', empresa_o_club: '', telefono: '', email: '' });
  };

  const totalPaginasCot = Math.max(1, Math.ceil(quoteHistoryTotal / cotizacionesPorPagina));
  const indexUltimaCot = paginaActual * cotizacionesPorPagina;
  const indexPrimeraCot = indexUltimaCot - cotizacionesPorPagina;
  const cotizacionesPaginadas = quoteHistoryLoading || quoteHistoryError ? [] : cotizaciones;

  if (userRole !== 'Administrador') return null;

  return (
    <section className="animate-in fade-in slide-in-from-bottom-2 duration-500 space-y-8 relative">

      <style jsx global>{`
        @media screen {
          .print-only { display: none !important; }
        }
        @media print {
          html, body { background: white !important; margin: 0 !important; padding: 0 !important; height: auto !important; overflow: visible !important; }
          body > :not(.print-only) { display: none !important; }
          .print-only { display: block !important; position: absolute; top: 0; left: 0; width: 100%; }
          #print-carta { display: block !important; width: 100%; }
          #print-ticket { display: block !important; width: 58mm; padding: 2mm; font-family: 'Courier New', Courier, monospace; font-size: 10pt; font-weight: 700; line-height: 1.2; color: black; }
          ${tipoImpresion === 'carta' ? '@page { size: letter; margin: 10mm; }' : ''}
          ${tipoImpresion === 'ticket' ? '@page { size: 58mm auto; margin: 0; }' : ''}
        }
      `}</style>

      {/* SECCIÓN 1: COTIZACIONES */}
      <div className="space-y-6 no-print">
        {loadError && <div role="alert" className="actv-feedback flex flex-wrap items-center gap-3 rounded-lg p-3 text-sm">
          <span>No se pudo actualizar toda la información de cotizaciones.</span>
          <button data-actv-command="secondary" onClick={() => void cargarDatosB2B()}>Volver a consultar</button>
        </div>}
        {notice && <p role="status" className="actv-feedback rounded-lg bg-[var(--actv-wash)] p-3 text-sm">{notice}</p>}
        {pendingRecovery && <div role="status" className="actv-feedback flex flex-wrap items-center gap-3 rounded-lg p-3 text-sm">
          <span>Hay un guardado sin confirmar. Consulta el registro original antes de repetir la operación.</span>
          <button type="button" data-actv-command="secondary" disabled={checkingRecovery || guardando} onClick={() => void recoverPriorCreates()}>
            {checkingRecovery ? 'Consultando…' : 'Consultar guardados pendientes'}
          </button>
        </div>}


        <div data-console-quote-heading><div><h2>Cotizaciones</h2><p>Prepara un presupuesto o consulta uno guardado.</p></div>
            <div data-console-quote-toolbar>
              <button data-actv-command="secondary" onClick={event => { event.currentTarget.focus({ preventScroll: true }); if (resumePendingCreation()) return; setFormError(''); setSelectedRequest(null); setShowModalCliente(true); }} className="flex-1 md:flex-none"><Users className="w-4 h-4 mr-2 text-slate-400" /> Nuevo Cliente</button>
              <button data-actv-command="secondary" onClick={event => { event.currentTarget.focus({ preventScroll: true }); setFormError(''); setShowModalServicio(true); }} className="flex-1 md:flex-none"><Briefcase className="w-4 h-4 mr-2 text-slate-400" /> Nuevo Servicio</button>
              <button data-actv-command="primary" onClick={event => { event.currentTarget.focus({ preventScroll: true }); if (resumePendingCreation()) return; setFormError(''); setSelectedRequest(null); setShowModalCotizacion(true); }} className="w-full md:w-auto"><PlusCircle className="w-4 h-4 mr-2" /> Nueva Cotización</button>
            </div>
        </div>
        <section aria-labelledby="quote-requests-title" className="border-b border-[var(--actv-rule)] pb-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
            <h2 id="quote-requests-title" className="font-semibold">Solicitudes web</h2>
            <button type="button" data-actv-command="text" onClick={() => { setQuoteRequestsLoading(true); setQuoteReload(value => value + 1); }}>Actualizar solicitudes</button>
          </div>
          <div className="grid grid-cols-1 items-end gap-3 pb-3 sm:grid-cols-[auto_minmax(0,1fr)]">
            <div className="flex gap-2" aria-label="Estado de solicitudes">
              <button type="button" data-actv-command={quoteArchived ? 'secondary' : 'primary'} aria-pressed={!quoteArchived}
                onClick={() => { if (quoteArchived) updateInbox(quoteQuery, false, 0); }}>Pendientes</button>
              <button type="button" data-actv-command={quoteArchived ? 'primary' : 'secondary'} aria-pressed={quoteArchived}
                onClick={() => { if (!quoteArchived) updateInbox(quoteQuery, true, 0); }}>Archivadas</button>
            </div>
            <label className="min-w-0 text-sm">Buscar solicitud<input className="actv-control w-full" type="search" maxLength={120}
              value={quoteQuery} placeholder="Evento, cliente o correo" onChange={event => updateInbox(event.target.value, quoteArchived, 0)} /></label>
          </div>
          {quoteRequestsLoading ? <p role="status" className="py-4 text-sm">Consultando solicitudes…</p>
            : quoteRequestsError ? <p role="alert">No se pudieron consultar las solicitudes web.</p>
            : quoteRequests.length ? <>
              <p className="pb-2 text-sm text-[var(--actv-neutral)]" role="status">{quoteOffset + 1}–{Math.min(quoteOffset + quotePageSize, quoteRequestTotal)} de {quoteRequestTotal} solicitudes</p>
              <ul className="divide-y divide-[var(--actv-rule)]">
                {quoteRequests.map(request => <li key={request.id} className="grid grid-cols-1 gap-3 py-3 sm:flex sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1 break-words">
                    <h3 className="font-bold">{request.event_name}</h3>
                    <p className="text-sm">{request.name}{request.company && ' · ' + request.company} · {request.email}{request.phone && ' · ' + request.phone}</p>
                    <p className="text-sm">{request.attendees} participantes{request.event_date && ' · ' + request.event_date}</p>
                    {request.details && <p className="text-sm whitespace-pre-wrap mt-1">{request.details}</p>}
                    {quoteArchived && request.archive_reason && <p className="mt-2 text-sm">Motivo de archivo: {request.archive_reason}</p>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!quoteArchived && <button type="button" data-actv-command="secondary" onClick={() => prepareRequest(request)}>Preparar cotización</button>}
                    <button type="button" data-actv-command="text" onClick={() => { setRequestAction(request); setArchiveError(''); setArchiveReason(''); }}>{quoteArchived ? 'Regresar a pendientes' : 'Archivar'}</button>
                  </div>
                </li>)}
              </ul>
              {quoteRequestTotal > quotePageSize && <div className="mt-3 flex items-center justify-between gap-3">
                <button type="button" data-actv-command="secondary" disabled={quoteOffset === 0} onClick={() => updateInbox(quoteQuery, quoteArchived, Math.max(0, quoteOffset - quotePageSize))}>Anterior</button>
                <span className="text-sm">Página {Math.floor(quoteOffset / quotePageSize) + 1} de {Math.ceil(quoteRequestTotal / quotePageSize)}</span>
                <button type="button" data-actv-command="secondary" disabled={quoteOffset + quotePageSize >= quoteRequestTotal} onClick={() => updateInbox(quoteQuery, quoteArchived, quoteOffset + quotePageSize)}>Siguiente</button>
              </div>}
            </> : <p className="py-3 text-sm">{quoteQuery.trim() ? 'No hay solicitudes que coincidan con la búsqueda.' : quoteArchived ? 'Todavía no hay solicitudes archivadas.' : 'No hay solicitudes web pendientes.'}</p>}
        </section>
        {requestAction && <OperationsDialog label={quoteArchived ? 'Regresar solicitud' : 'Archivar solicitud'} subtitle={requestAction.event_name}
          busy={archiving} error={archiveError} onDismiss={() => setRequestAction(null)}>
          <form onSubmit={confirmRequestAction}>
            {quoteArchived ? <p>La solicitud volverá a la lista de pendientes.</p> : <><p>Conservamos la solicitud para poder recuperarla después.</p>
              <label className="mt-3 block text-sm">Motivo del archivo<textarea className="actv-control w-full" required minLength={3} maxLength={500} value={archiveReason} onChange={event => setArchiveReason(event.target.value)} /></label></>}
            <div data-console-dialog-actions className="mt-5">
              <button type="button" data-actv-command="secondary" disabled={archiving} onClick={() => setRequestAction(null)}>Cancelar</button>
              <button type="submit" data-actv-command="primary" disabled={archiving || (!quoteArchived && archiveReason.trim().length < 3)}>{archiving ? 'Guardando…' : quoteArchived ? 'Regresar a pendientes' : 'Archivar solicitud'}</button>
            </div>
          </form>
        </OperationsDialog>}


        {/* CABECERA */}
        <div className="bg-white p-6 md:p-8 rounded-3xl shadow-sm ring-1 ring-slate-200">
          <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center border-b border-slate-100 pb-5 gap-4">
            <div>
              <h2 className="text-xl font-black text-slate-900 tracking-tight flex items-center">
                <FileText className="mr-2.5 text-slate-900 w-6 h-6" /> Cotizaciones guardadas
              </h2>
              <p className="text-xs font-medium text-slate-500 mt-1">Busca por cliente, carrera, folio o estado comercial.</p>
            </div>

          </div>

          {/* BARRA DE BÚSQUEDA Y FILTROS */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 mt-5">
            <div className="md:col-span-2 relative group">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 group-focus-within:text-slate-900 transition-colors" />
              <input data-actv-field
                type="text"
                aria-label="Buscar cotizaciones" placeholder="Buscar por folio, evento o cliente..."
                value={busquedaCotizacion}
                onChange={(e) => cambiarBusquedaCotizacion(e.target.value)}
                className="w-full pl-11 pr-4 py-3 bg-slate-50 border border-slate-200 focus:border-slate-400 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 font-medium"
              />
            </div>
            <div className="relative">
              <ArrowUpDown className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
              <select data-actv-field aria-label="Ordenar cotizaciones"
                value={ordenCotizacion}
                onChange={(e) => cambiarOrdenCotizacion(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 text-slate-900 text-sm rounded-xl pl-11 pr-8 py-3 focus:border-slate-400 font-bold appearance-none cursor-pointer"
              >
                <option value="reciente">Más recientes</option>
                <option value="antigua">Más antiguas</option>
                <option value="az">A - Z (Evento)</option>
                <option value="za">Z - A (Evento)</option>
              </select>
              <ChevronDown className="absolute right-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
            </div>
            <select className="actv-control" aria-label="Filtrar por estado de cotización" value={quoteState}
              onChange={event => { setQuoteHistoryLoading(true); setQuoteState(event.target.value); setPaginaActual(1); }}>
              <option value="">Todos los estados</option>{quoteStates.map(state => <option key={state}>{state}</option>)}
            </select>
          </div>
        </div>

        {followupQuote && <QuoteFollowupDialog quote={followupQuote} onDismiss={() => setFollowupQuote(null)}
          onUpdated={() => setQuoteReload(value => value + 1)} />}

        {/* TABLA PRINCIPAL */}
        <div className="bg-white rounded-3xl ring-1 ring-slate-200 overflow-hidden shadow-sm">
          <div data-actv-record-region className="overflow-x-auto">
            <table data-actv-records role="table" aria-label="Cotizaciones realizadas" className="w-full text-left text-sm ">
              <thead role="rowgroup" className="bg-slate-50/50 border-b border-slate-100">
                <tr role="row">
                  <th role="columnheader" className="px-6 py-4 font-bold text-slate-700 uppercase text-[10px] tracking-widest">Folio</th>
                  <th role="columnheader" className="px-6 py-4 font-bold text-slate-700 uppercase text-[10px] tracking-widest">Fecha de elaboración</th>
                  <th role="columnheader" className="px-6 py-4 font-bold text-slate-700 uppercase text-[10px] tracking-widest">Evento / Fecha Meta</th>
                  <th role="columnheader" className="px-6 py-4 font-bold text-slate-700 uppercase text-[10px] tracking-widest">Cliente Corporativo</th>
                  <th role="columnheader" className="px-6 py-4 font-bold text-slate-700 uppercase text-[10px] tracking-widest text-center">Asistentes</th>
                  <th role="columnheader" className="px-6 py-4 font-bold text-slate-700 uppercase text-[10px] tracking-widest text-right">Importe cotizado</th>
                  <th role="columnheader" className="px-6 py-4 font-bold text-slate-700 uppercase text-[10px] tracking-widest">Estado</th>
                  <th role="columnheader" className="px-6 py-4 font-bold text-slate-700 uppercase text-[10px] tracking-widest text-right">Acciones</th>
                </tr>
              </thead>
              <tbody role="rowgroup" className="divide-y divide-slate-50">
                {cotizacionesPaginadas.map(c => (
                  <tr role="row" key={c.id} className="hover:bg-slate-50/80 transition-colors group">
                    <td role="cell" className="px-6 py-4 font-black text-indigo-600"><span data-record-label aria-hidden="true">Folio</span>COT-{String(c.folio).padStart(4, '0')}</td>
                    <td role="cell" className="px-6 py-4 font-medium text-slate-500"><span data-record-label aria-hidden="true">Fecha de elaboración</span>{new Date(c.created_at).toLocaleDateString('es-MX')}</td>
                    <td data-record-cell="title" role="cell" className="px-6 py-4">
                      <p className="font-bold text-slate-900 tracking-tight">{c.nombre_evento}</p>
                      <p className="text-[10px] text-slate-400 font-medium mt-0.5 flex items-center"><Calendar size={11} className="mr-1"/> Meta: {c.fecha_evento || 'Por definir'}</p>
                    </td>
                    <td role="cell" className="px-6 py-4"><span data-record-label aria-hidden="true">Cliente</span>
                      <p className="font-bold text-slate-700">{c.clientes?.nombre_completo}</p>
                      <p className="text-[10px] text-slate-400 font-black uppercase mt-0.5 bg-slate-100 w-fit px-1.5 rounded">{c.clientes?.empresa_o_club || 'Particular'}</p>
                    </td>
                    <td role="cell" className="px-6 py-4 text-center font-bold text-slate-600 text-base"><span data-record-label aria-hidden="true">Asistentes</span>{c.asistentes_esperados.toLocaleString()}</td>
                    <td role="cell" className="px-6 py-4 text-right font-black text-slate-900 text-base"><span data-record-label aria-hidden="true">Importe cotizado</span>${parseFloat(String(c.total || 0)).toLocaleString('es-MX')}</td>
                    <td role="cell" className="px-6 py-4 text-sm font-semibold"><span data-record-label aria-hidden="true">Estado</span>{quoteStateLabel(c.estado)}</td>
                    <td data-record-cell="actions" role="cell" className="px-6 py-4 text-right">
                      <div data-console-quote-actions>
                        <button type="button" data-actv-command="secondary" onClick={() => setFollowupQuote(c)} aria-label={`Seguimiento de cotización COT-${String(c.folio).padStart(4,'0')}`}>Seguimiento</button>
                        <button data-actv-command="secondary" onClick={() => enviarWhatsApp(c)} title="Enviar Resumen WhatsApp">
                          <MessageCircle size={16} aria-hidden="true" /> WhatsApp
                        </button>
                        <button data-actv-command="text" onClick={() => manejarImpresion(c, 'ticket')} title="Imprimir Ticket 58mm">
                          <FileText size={16} aria-hidden="true" /> Ticket 58 mm
                        </button>
                        <button data-actv-command="text" onClick={() => manejarImpresion(c, 'carta')} title="Imprimir Propuesta Carta">
                          <Printer size={16} aria-hidden="true" /> Carta
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {quoteHistoryLoading ? <p role="status" className="px-4 py-5">Consultando cotizaciones…</p> : quoteHistoryError ? <div role="alert" className="flex flex-wrap gap-3 px-4 py-5"><p>No se pudieron consultar las cotizaciones.</p><button data-actv-command="secondary" onClick={() => setQuoteReload(value => value + 1)}>Volver a consultar</button></div> : quoteHistoryTotal === 0 && (
            <div className="px-4 py-8 text-center">
              <FileText className="w-12 h-12 text-slate-200 mx-auto mb-4" />
              <p className="text-slate-400 font-bold tracking-tight">No se encontraron cotizaciones en la base de datos.</p>
            </div>
          )}
        </div>

        {/* PAGINACIÓN */}
        {!quoteHistoryLoading && !quoteHistoryError && quoteHistoryTotal > 0 && (
          <div className="flex flex-col sm:flex-row justify-between items-center bg-white p-5 rounded-3xl ring-1 ring-slate-200 shadow-sm gap-4">
            <p className="text-xs text-slate-500 font-bold">
              Mostrando <span className="text-slate-900">{indexPrimeraCot + 1}</span> a <span className="text-slate-900">{Math.min(indexUltimaCot, quoteHistoryTotal)}</span> de <span className="text-slate-900">{quoteHistoryTotal}</span> cotizaciones
            </p>
            <div className="flex gap-2">
              <button data-actv-command="icon" aria-label="Página anterior"
                onClick={() => { setQuoteHistoryLoading(true); setPaginaActual(prev => Math.max(prev - 1, 1)); }}
                disabled={paginaActual === 1}
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <div className="flex items-center px-5 bg-slate-50 border border-slate-200 rounded-xl text-[11px] font-black text-slate-700 uppercase tracking-widest">
                Página {paginaActual} / {totalPaginasCot}
              </div>
              <button data-actv-command="icon" aria-label="Página siguiente"
                onClick={() => { setQuoteHistoryLoading(true); setPaginaActual(prev => Math.min(prev + 1, totalPaginasCot)); }}
                disabled={paginaActual === totalPaginasCot}
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* SECCIÓN 2: GESTIÓN DE SERVICIOS */}
      <div className="space-y-6 no-print pt-4">
        <div className="border-b border-slate-100 pb-4">
          <h2 className="text-lg font-black text-slate-900 tracking-tight flex items-center">
            <Briefcase className="mr-2 text-slate-900 w-5 h-5" /> Catálogo Base de Servicios
          </h2>
          <p className="text-xs font-medium text-slate-500 mt-1">Administra la lista de precios y conceptos estándar del catálogo.</p>
        </div>

        <div data-actv-record-region className="bg-white rounded-3xl ring-1 ring-slate-200 overflow-hidden shadow-sm">
          <table data-actv-records role="table" aria-label="Catálogo de servicios" className="w-full text-left text-sm ">
            <thead role="rowgroup">
              <tr role="row" className="bg-slate-50/50 border-b border-slate-100">
                <th role="columnheader" className="px-6 py-4 font-bold text-slate-700 uppercase text-[10px] tracking-widest">Nombre del Servicio</th>
                <th role="columnheader" className="px-6 py-4 font-bold text-slate-700 uppercase text-[10px] tracking-widest">Precio Base Unitario</th>
                <th role="columnheader" className="px-6 py-4 font-bold text-slate-700 uppercase text-[10px] tracking-widest">Tipo de Cobro</th>
                <th role="columnheader" className="px-6 py-4 font-bold text-slate-700 uppercase text-[10px] tracking-widest text-right">Acciones</th>
              </tr>
            </thead>
            <tbody role="rowgroup" className="divide-y divide-slate-50">
              {servicios.map(s => (
                <tr role="row" key={s.id} className="hover:bg-slate-50/80 transition-colors group">
                  <td data-record-cell="title" role="cell" className="px-6 py-4 font-bold text-slate-900 text-sm">{s.nombre}</td>
                  <td role="cell" className="px-6 py-4 font-black text-slate-700"><span data-record-label aria-hidden="true">Precio unitario</span>${parseFloat(String(s.precio_unitario)).toLocaleString('es-MX')}</td>
                  <td role="cell" className="px-6 py-4"><span data-record-label aria-hidden="true">Tipo de cobro</span><span className="text-[10px] font-black text-slate-400 bg-slate-100 px-2 py-0.5 rounded uppercase">{s.tipo_cobro}</span></td>
                  <td data-record-cell="actions" role="cell" className="px-6 py-4 text-right">
                    <div className="flex justify-end gap-2">
                      <button data-actv-command="icon" aria-label="Editar servicio" onClick={event => { event.currentTarget.focus({ preventScroll: true }); abrirEdicionServicio(s); }}>
                        <Edit size={15} />
                      </button>
                      <button data-actv-command="danger" data-actv-icon aria-label="Eliminar servicio" onClick={() => setDeleteService({id: s.id, nombre: s.nombre})}>
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {deleteService && <OperationsConfirm label="Eliminar servicio" description={`¿Eliminar "${deleteService.nombre}" del catálogo general?`} action="Eliminar servicio" onDismiss={() => setDeleteService(null)} onConfirm={() => handleEliminarServicio(deleteService.id)} />}
      {/* MODAL: EDITAR SERVICIO BASE */}
      {isMounted && editandoServicio && createPortal(
        <OperationsDialog label="Editar servicio" icon={Edit} closeLabel="Cerrar edición" busy={guardando} error={formError} onDismiss={() => setEditandoServicio(null)}>
          <div>
            <form onSubmit={handleActualizarServicio} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-[10px] font-bold text-slate-700 uppercase tracking-wider pl-1">Nombre</label>
                <input data-actv-field aria-label="Nombre del servicio" required className="w-full bg-slate-50 border border-slate-200 p-3 rounded-xl text-sm text-slate-900 font-medium focus:border-slate-400" value={formEditServicio.nombre} onChange={e => setFormEditServicio({...formEditServicio, nombre: e.target.value})} />
              </div>
              <div className="space-y-1.5">
                <label className="text-[10px] font-bold text-slate-700 uppercase tracking-wider pl-1">Precio Unitario ($)</label>
                <input data-actv-field aria-label="Precio unitario" required type="number" step="0.01" className="w-full bg-slate-50 border border-slate-200 p-3 rounded-xl text-sm text-slate-900 font-black focus:border-slate-400" value={formEditServicio.precio_unitario} onChange={e => setFormEditServicio({...formEditServicio, precio_unitario: e.target.value})} />
              </div>
              <div className="space-y-1.5">
                <label className="text-[10px] font-bold text-slate-700 uppercase tracking-wider pl-1">Tipo de Cobro</label>
                <div className="relative">
                  <select data-actv-field aria-label="Tipo de cobro" className="w-full bg-slate-50 border border-slate-200 p-3 rounded-xl text-sm text-slate-900 font-bold appearance-none cursor-pointer focus:border-slate-400" value={formEditServicio.tipo_cobro} onChange={e => setFormEditServicio({...formEditServicio, tipo_cobro: e.target.value})}>
                    <option value="Fijo">Precio Fijo</option>
                    <option value="Por Atleta">Por Atleta</option>
                  </select>
                  <ChevronDown className="absolute right-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                </div>
              </div>
              <button data-actv-command="primary" type="submit" disabled={guardando} className="w-full mt-2">Guardar Cambios</button>
            </form>
          </div>
        </OperationsDialog>,
        document.body
      )}

      {/* ✅ CORRECCIÓN RESPONSIVA: MODAL COMPLETO DE NUEVA COTIZACIÓN BLINDADO CONTRA EL SALTO SUPERIOR */}
      {isMounted && showModalCotizacion && createPortal(
        <OperationsDialog label="Nueva cotización" icon={Calculator} closeLabel="Cerrar cotización" wide busy={guardando} error={formError} onDismiss={cerrarModalCotizacion}>
          <div className="grid min-w-0 grid-cols-1 gap-5 lg:grid-cols-5">

            {/* LADO IZQUIERDO: FORMULARIO */}
            <div className="lg:col-span-3">
              {selectedRequest && <div className="border-b pb-4 mb-5 text-sm break-words">
                  <p>{selectedRequest.name} · {selectedRequest.email} · {selectedRequest.phone}</p>
                  {selectedRequest.details && <p className="whitespace-pre-wrap mt-1">{selectedRequest.details}</p>}
                </div>}
              <form id="formCot" onSubmit={handleGuardarCotizacion} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold text-slate-700 uppercase tracking-wider pl-1">Cliente Corporativo *</label>
                  <div className="relative">
                    <select data-actv-field aria-label="Cliente" required value={formCotizacion.cliente_id} onChange={e => setFormCotizacion({...formCotizacion, cliente_id: e.target.value})} className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-xl text-slate-900 font-bold appearance-none cursor-pointer focus:border-slate-400">
                      <option value="">Seleccionar cliente...</option>
                      {clientes.map(c => <option key={c.id} value={c.id}>{c.nombre_completo} ({c.empresa_o_club})</option>)}
                    </select>
                    <ChevronDown className="absolute right-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="md:col-span-2 space-y-1.5">
                    <label className="text-[10px] font-bold text-slate-700 uppercase tracking-wider pl-1">Nombre del Evento *</label>
                    <input data-actv-field required placeholder="Ej. 5K Matamoros" aria-label="Nombre del evento" value={formCotizacion.nombre_evento} onChange={e => setFormCotizacion({...formCotizacion, nombre_evento: e.target.value})} className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-xl text-slate-900 font-medium focus:border-slate-400" />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="cotizacion-atletas" className="text-xs font-bold text-slate-700 pl-1">Atletas proyectados <span aria-hidden="true">*</span></label>
                    <input id="cotizacion-atletas" data-actv-field required type="number" min="1" value={formCotizacion.asistentes_esperados || ''} onChange={e => setFormCotizacion({...formCotizacion, asistentes_esperados: parseInt(e.target.value)})} className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-xl font-black text-slate-900 focus:border-slate-400" />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-[10px] font-bold text-slate-700 uppercase tracking-wider pl-1">Fecha del Evento</label>
                    <input data-actv-field type="date" aria-label="Fecha del evento" value={formCotizacion.fecha_evento} onChange={e => setFormCotizacion({...formCotizacion, fecha_evento: e.target.value})} className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-xl text-slate-900 font-medium focus:border-slate-400" />
                  </div>
                </div>

                <div className="pt-5 border-t border-slate-100 mt-6">
                  <label className="block text-xs font-black text-slate-900 uppercase tracking-wider mb-3 pl-1">Servicios y Conceptos a Cotizar</label>
                  <div className="space-y-2.5 max-h-60 overflow-y-auto pr-2 pb-4 custom-scrollbar">
                    {servicios.map(s => {
                      const isSelected = serviciosSeleccionados.includes(s.id);
                      const precioActual = preciosCustom[s.id] !== undefined ? preciosCustom[s.id] : s.precio_unitario;

                      return (
                        <div key={s.id} className={`p-4 rounded-xl border flex flex-col sm:flex-row justify-between sm:items-center gap-3 transition-colors ${isSelected ? 'bg-slate-50 border-slate-900' : 'bg-white border-slate-200 hover:border-slate-300'}`}>
                          <label className="actv-choice flex-1" data-console-service-choice>
                            <input type="checkbox" checked={isSelected} onChange={() => toggleServicio(s.id)} />
                            <span className="w-full justify-start"><strong>{s.nombre}</strong><small>{s.tipo_cobro}</small></span>
                          </label>

                          <div className="flex items-center gap-3 justify-between sm:justify-end">
                            <div className={`flex items-center border rounded-xl px-3 py-1.5 transition-all ${isSelected ? 'bg-white border-slate-400 shadow-sm' : 'bg-slate-50 border-slate-200'}`}>
                              <span className="text-slate-400 text-xs font-black mr-1.5">$</span>
                              <input data-actv-field
                                type="number"
                                step="0.01"
                                value={precioActual}
                                aria-label={'Precio unitario de ' + s.nombre}
                                onChange={(e) => setPreciosCustom({...preciosCustom, [s.id]: e.target.value})}
                                className="w-20 text-right text-sm font-black text-slate-900 bg-transparent"
                              />
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </form>
            </div>

            {/* LADO DERECHO: RESUMEN */}
            <div className="lg:col-span-2 bg-[var(--actv-panel)] rounded-md border border-[var(--actv-rule)] p-4 md:p-5 flex flex-col text-[var(--actv-ink)] h-fit justify-between">
              <div>
                <h3 className="text-base font-semibold mb-4 border-b border-[var(--actv-rule)] pb-3">Resumen de la cotización</h3>
                <div className="space-y-4 relative z-10">
                  <div className="flex justify-between text-[var(--actv-neutral)] text-sm"><span>Subtotal</span><span className="font-bold text-[var(--actv-ink)]">${subtotal.toLocaleString('es-MX')}</span></div>

                  <details data-console-disclosure>
                    <summary data-actv-disclosure><Percent size={19} aria-hidden="true" /><span data-console-disclosure-copy><strong>Descuento (opcional)</strong><span>{montoDescuentoCalculado > 0 ? `-$${montoDescuentoCalculado.toLocaleString("es-MX")}` : "Sin descuento"}</span></span></summary>
                    <div data-console-disclosure-body className="space-y-3">
                    <div className="flex flex-wrap justify-between items-center gap-2">
                      <span className="text-xs font-bold text-[var(--actv-neutral)] flex items-center"><Percent className="w-3 h-3 mr-1"/> Tipo Descuento</span>
                      <div className="relative">
                        <select data-actv-field aria-label="Tipo de descuento"
                          className="bg-transparent text-[10px] uppercase font-black text-[var(--actv-neutral)] tracking-wider text-right cursor-pointer pr-4 appearance-none"
                          value={formCotizacion.tipo_descuento}
                          onChange={e => setFormCotizacion({...formCotizacion, tipo_descuento: e.target.value})}
                        >
                          <option value="Fijo">Total ($)</option>
                          <option value="Porcentaje">Porcentaje (%)</option>
                          <option value="Por Atleta">Por Atleta ($)</option>
                        </select>
                        <ChevronDown className="absolute right-0 top-1/2 -translate-y-1/2 h-3 w-3 text-slate-500 pointer-events-none" />
                      </div>
                    </div>
                    <div className="flex justify-between items-center text-[var(--actv-neutral)]">
                      <span className="text-xs font-medium">Monto / Valor:</span>
                      <input data-actv-field type="number" step="0.01" className="w-24 bg-[var(--actv-control-paper)] rounded-lg p-1.5 text-right text-sm font-black text-[var(--actv-ink)] focus:border-slate-500" aria-label="Descuento" value={formCotizacion.descuento || ''} onChange={e => setFormCotizacion({...formCotizacion, descuento: parseFloat(String(e.target.value)) || 0})} placeholder="0.00" />
                    </div>
                    {montoDescuentoCalculado > 0 && (
                      <div className="text-right text-[10px] text-red-400 font-bold pt-1 border-t border-slate-900">- ${montoDescuentoCalculado.toLocaleString('es-MX')} Aplicados</div>
                    )}
                    </div>
                  </details>

                  <div className="flex justify-between text-[var(--actv-neutral)] text-sm"><span>I.V.A. (16%)</span><span className="font-bold text-[var(--actv-ink)]">${iva.toLocaleString('es-MX')}</span></div>
                </div>
              </div>
              <div className="border-t border-[var(--actv-rule)] pt-6 mt-8 relative z-10">
                {previewError && <p className="text-sm text-red-700 mb-3" role="status">{previewError}</p>}
                <div className="flex justify-between items-end mb-6"><span className="text-xs font-black text-[var(--actv-neutral)] uppercase tracking-wider">Total Neto</span><span className="text-3xl font-black text-[var(--actv-focus)] tracking-tighter">${total.toLocaleString('es-MX')}</span></div>
                <button data-actv-command="primary" type="submit" form="formCot" disabled={guardando || !formCotizacion.cliente_id || serviciosSeleccionados.length === 0 || !preview} className="w-full">
                  {guardando ? 'Guardando...' : 'Guardar cotización'}
                </button>
              </div>
            </div>
          </div>
        </OperationsDialog>,
        document.body
      )}

      {/* MODAL: NUEVO CLIENTE */}
      {isMounted && showModalCliente && createPortal(
        <OperationsDialog label={selectedRequest ? 'Cliente de la solicitud' : 'Alta de cliente'} icon={Users} closeLabel="Cerrar alta de cliente" busy={guardando} error={formError} onDismiss={cerrarModalCliente}>
          <div>
            {selectedRequest && <section className="space-y-3 border-b border-[var(--actv-rule)] pb-4 mb-4" aria-label="Elegir cliente existente">
              <h3 className="font-semibold">¿Ya está registrado?</h3>
              <p className="text-sm">{contactMatches.length ? `${contactMatches.length} ${contactMatches.length === 1 ? 'cliente coincide' : 'clientes coinciden'} con el teléfono o correo de la solicitud. Confirma a quién corresponde antes de continuar.` : 'Si reconoces al cliente en el directorio, puedes reutilizarlo.'}</p>
              <label className="grid gap-1 text-sm font-medium">Cliente existente
                <select data-actv-field value={requestClientId} onChange={event => setRequestClientId(event.target.value)} disabled={guardando}>
                  <option value="">Selecciona un cliente</option>
                  {contactMatches.length > 0 && <optgroup label="Coincidencias de contacto">{contactMatches.map(client => <option key={client.id} value={client.id}>{clientOption(client)}</option>)}</optgroup>}
                  {clientes.some(client => !matchingClientIds.has(client.id)) && <optgroup label="Otros clientes">{clientes.filter(client => !matchingClientIds.has(client.id)).map(client => <option key={client.id} value={client.id}>{clientOption(client)}</option>)}</optgroup>}
                </select>
              </label>
              <button data-actv-command="secondary" type="button" disabled={!requestClientId || guardando || clientPending} onClick={useRequestClient}>Usar cliente seleccionado</button>
            </section>}
            <form onSubmit={handleGuardarCliente} className="space-y-4">
              {selectedRequest && <h3 className="font-semibold">Registrar un cliente nuevo</h3>}
              <label className="grid gap-1">Nombre del cliente * <input data-actv-field aria-label="Nombre del cliente" required placeholder="Nombre Completo *" className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-xl text-sm text-slate-900 font-medium focus:border-slate-400" value={formCliente.nombre_completo} onChange={e => setFormCliente({...formCliente, nombre_completo: e.target.value})} /></label>
              <label className="grid gap-1">Empresa o club <input data-actv-field aria-label="Empresa o club" placeholder="Empresa o Club" className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-xl text-sm text-slate-900 font-medium focus:border-slate-400" value={formCliente.empresa_o_club} onChange={e => setFormCliente({...formCliente, empresa_o_club: e.target.value})} /></label>
              <label className="grid gap-1">Teléfono * <input data-actv-field aria-label="Teléfono" required type="tel" placeholder="Teléfono *" className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-xl text-sm text-slate-900 font-black focus:border-slate-400" value={formCliente.telefono} onChange={e => setFormCliente({...formCliente, telefono: e.target.value})} /></label>
              <label className="grid gap-1">Correo electrónico <input data-actv-field aria-label="Correo electrónico" type="email" placeholder="Correo Electrónico" className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-xl text-sm text-slate-900 font-medium focus:border-slate-400" value={formCliente.email} onChange={e => setFormCliente({...formCliente, email: e.target.value})} /></label>
              <button data-actv-command="primary" type="submit" disabled={guardando} className="w-full mt-2">{selectedRequest ? 'Registrar cliente y preparar cotización' : 'Guardar Cliente'}</button>
            </form>
          </div>
        </OperationsDialog>,
        document.body
      )}

      {/* MODAL: NUEVO SERVICIO */}
      {isMounted && showModalServicio && createPortal(
        <OperationsDialog label="Alta de servicio" icon={Briefcase} closeLabel="Cerrar alta de servicio" busy={guardando} error={formError} onDismiss={() => setShowModalServicio(false)}>
          <div >
            <form onSubmit={handleGuardarServicio} className="space-y-4">
              <label className="grid gap-1">Nombre del servicio * <input data-actv-field aria-label="Nombre del servicio" required placeholder="Nombre Servicio *" className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-xl text-sm text-slate-900 font-medium focus:border-slate-400" value={formServicio.nombre} onChange={e => setFormServicio({...formServicio, nombre: e.target.value})} /></label>
              <label className="grid gap-1">Precio unitario * <input data-actv-field aria-label="Precio unitario" required type="number" step="0.01" placeholder="Precio Unitario *" className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-xl text-sm text-slate-900 font-black focus:border-slate-400" value={formServicio.precio_unitario} onChange={e => setFormServicio({...formServicio, precio_unitario: e.target.value})} /></label>
              <div className="relative">
                <select data-actv-field aria-label="Tipo de cobro" className="w-full bg-slate-50 border border-slate-200 p-3.5 rounded-xl text-sm text-slate-900 font-bold appearance-none cursor-pointer focus:border-slate-400" value={formServicio.tipo_cobro} onChange={e => setFormServicio({...formServicio, tipo_cobro: e.target.value})}>
                  <option value="Fijo">Precio Fijo</option>
                  <option value="Por Atleta">Por Atleta</option>
                </select>
                <ChevronDown className="absolute right-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
              </div>
              <button data-actv-command="primary" type="submit" disabled={guardando} className="w-full mt-2">Guardar Servicio</button>
            </form>
          </div>
        </OperationsDialog>,
        document.body
      )}

      {/* ========================================================================= */}
      {/* VISTAS DE IMPRESIÓN (INALTERADAS)                                         */}
      {/* ========================================================================= */}
      {isMounted && cotizacionParaImprimir && createPortal(
        <div className="print-only">
          {tipoImpresion === 'carta' && (
            <div id="print-carta" className="bg-white text-slate-900 p-10 font-sans z-[9999]">
              <div className="flex justify-between items-start border-b-4 border-slate-900 pb-6 mb-10">
                <div>
                  <img src="https://actv.mx/wp-content/uploads/2026/02/Logo-ACTV-2026-min.png" alt="ACTV Logo" className="h-16 mb-4" />
                  <p className="text-xs font-bold uppercase text-slate-500">Tu Carrera Comienza Aquí</p>
                </div>
                <div className="text-right">
                  <h1 className="text-4xl font-black text-slate-900 uppercase">Cotización</h1>
                  <p className="text-indigo-600 font-black text-xl">COT-{String(cotizacionParaImprimir.folio).padStart(4, '0')}</p>
                  <p className="text-sm font-bold text-slate-500 mt-1">Fecha: {new Date(cotizacionParaImprimir.created_at).toLocaleDateString('es-MX')}</p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-10 mb-10">
                <div>
                  <h4 className="text-[10px] font-black uppercase text-indigo-600 mb-2 border-b border-indigo-100 pb-1">Datos del Cliente</h4>
                  <p className="text-xl font-black uppercase">{cotizacionParaImprimir.clientes?.nombre_completo}</p>
                  <p className="font-bold text-slate-600 uppercase text-sm">{cotizacionParaImprimir.clientes?.empresa_o_club}</p>
                  <div className="mt-2 text-sm text-slate-500 space-y-1">
                    <p className="flex items-center"><Phone size={12} className="mr-2"/> {cotizacionParaImprimir.clientes?.telefono}</p>
                    <p className="flex items-center"><Mail size={12} className="mr-2"/> {cotizacionParaImprimir.clientes?.email}</p>
                  </div>
                </div>
                <div className="bg-slate-50 p-6 rounded-2xl border border-slate-100">
                  <h4 className="text-[10px] font-black uppercase text-indigo-600 mb-2">Detalles del Evento</h4>
                  <p className="text-lg font-black uppercase text-slate-800">{cotizacionParaImprimir.nombre_evento}</p>
                  <p className="flex items-center text-sm font-bold text-slate-600 mt-2"><Calendar size={14} className="mr-2"/> {cotizacionParaImprimir.fecha_evento || 'Por definir'}</p>
                  <p className="flex items-center text-sm font-bold text-slate-600 mt-1"><Users size={14} className="mr-2"/> {cotizacionParaImprimir.asistentes_esperados} Atletas Proyectados</p>
                </div>
              </div>
              <table className="w-full text-left mb-10">
                <thead>
                  <tr className="bg-slate-900 text-white text-[10px] uppercase font-black tracking-widest">
                    <th className="p-4 rounded-l-xl">Servicio / Concepto</th>
                    <th className="p-4">Tipo</th>
                    <th className="p-4 text-center">P. Unitario</th>
                    <th className="p-4 text-right rounded-r-xl">Total Línea</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cotizacionParaImprimir.desglose_servicios?.map((srv, idx: number) => {
                    const pUnitario = parseFloat(String(srv.precio_unitario || srv.precio_aplicado || 0));
                    const tLinea = parseFloat(String(srv.total_linea || (srv.tipo === 'Por Atleta' ? pUnitario * (cotizacionParaImprimir.asistentes_esperados || 0) : pUnitario)));
                    return (
                      <tr key={idx} className="text-sm">
                        <td className="p-4 font-bold text-slate-800">{srv.nombre}</td>
                        <td className="p-4 text-xs text-slate-500 uppercase font-medium">{srv.tipo}</td>
                        <td className="p-4 text-center font-bold">${pUnitario.toLocaleString('es-MX')}</td>
                        <td className="p-4 text-right font-black">${tLinea.toLocaleString('es-MX')}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="flex justify-end mt-10">
                <div className="w-72 space-y-3">
                  <div className="flex justify-between text-slate-500 font-bold text-sm"><span>Subtotal:</span><span className="text-slate-900">${parseFloat(String(cotizacionParaImprimir.subtotal || 0)).toLocaleString('es-MX')}</span></div>
                  {parseFloat(String(cotizacionParaImprimir.descuento || 0)) > 0 && (
                    <div className="flex justify-between text-red-500 font-bold text-sm">
                      <span>Descuento</span>
                      <span>{describeQuoteDiscount(cotizacionParaImprimir)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-500 font-bold text-sm border-b pb-3"><span>I.V.A. (16%):</span><span className="text-slate-900">${parseFloat(String(cotizacionParaImprimir.iva || 0)).toLocaleString('es-MX')}</span></div>
                  <div className="flex justify-between items-end pt-3 text-slate-900"><span className="text-xs font-black uppercase">Total Neto</span><span className="text-3xl font-black text-indigo-600">${parseFloat(String(cotizacionParaImprimir.total || 0)).toLocaleString('es-MX')} MXN</span></div>
                </div>
              </div>
              <div className="mt-20 pt-10 border-t border-slate-100 grid grid-cols-2 gap-10">
                <div className="text-[10px] text-slate-400 space-y-2">
                  <p className="font-black text-slate-600 uppercase">Términos y Condiciones</p>
                  <ul className="list-disc pl-4 space-y-1">
                    <li>Vigencia de cotización: 15 días naturales.</li>
                    <li>Para confirmar fecha se requiere el 50% de anticipo.</li>
                    <li>Precios sujetos a cambios según número final de asistentes.</li>
                  </ul>
                </div>
                <div className="text-right text-[10px] font-black uppercase text-slate-500 flex flex-col justify-end">
                  <p>ACTV - Tu carrera comienza aquí</p>
                  <p>actv.mx</p>
                </div>
              </div>
            </div>
          )}
          {/* FORMATO 2: TICKET TERMICO (58MM) - Solo se dibuja si tipoImpresion es 'ticket' */}
          {tipoImpresion === 'ticket' && (
            <div id="print-ticket">
              <div style={{ textAlign: 'center', marginBottom: '5px' }}>
                <img src="https://actv.mx/wp-content/uploads/2026/02/Logo-ACTV-2026-min.png" alt="logo actv" style={{ width: '30mm', height: 'auto', margin: '0 auto 5px auto', display: 'block', filter: 'grayscale(100%) contrast(1.5)' }} />
                <h2 style={{ fontSize: '13pt', margin: 0, fontWeight: '900' }}>COTIZACION</h2>
                <p style={{ fontSize: '10pt', margin: 0 }}>COT-{String(cotizacionParaImprimir.folio).padStart(4, '0')}</p>
                <p style={{ fontSize: '8pt', margin: 0 }}>{new Date(cotizacionParaImprimir.created_at).toLocaleDateString('es-MX')}</p>
                <p style={{ marginTop: '5px' }}>==========================</p>
              </div>
              <p style={{ fontSize: '9pt' }}><strong>Cliente:</strong> {cotizacionParaImprimir.clientes?.nombre_completo}</p>
              <p style={{ fontSize: '9pt' }}><strong>Evento:</strong> {cotizacionParaImprimir.nombre_evento}</p>
              <p style={{ fontSize: '9pt' }}><strong>Atletas Proy:</strong> {cotizacionParaImprimir.asistentes_esperados}</p>
              <p>==========================</p>
              {cotizacionParaImprimir.desglose_servicios?.map((srv, idx: number) => {
                const pUnitario = parseFloat(String(srv.precio_unitario || srv.precio_aplicado || 0));
                const tLinea = parseFloat(String(srv.total_linea || (srv.tipo === 'Por Atleta' ? pUnitario * (cotizacionParaImprimir.asistentes_esperados || 0) : pUnitario)));
                return (
                  <div key={idx} style={{ marginBottom: '5px', fontSize: '8pt' }}>
                    <p style={{ fontWeight: '900', margin: 0 }}>{srv.nombre}</p>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>{srv.tipo === 'Por Atleta' ? `$${pUnitario} x Atl` : 'Fijo'}</span>
                      <span style={{ fontWeight: '900' }}>${tLinea.toLocaleString('es-MX')}</span>
                    </div>
                  </div>
                );
              })}
              <p style={{ marginTop: '5px' }}>==========================</p>
              <div style={{ fontSize: '9pt', textAlign: 'right' }}>
                <p>Sub: ${parseFloat(String(cotizacionParaImprimir.subtotal || 0)).toLocaleString('es-MX')}</p>
                {parseFloat(String(cotizacionParaImprimir.descuento || 0)) > 0 && (
                  <p>Desc: -${parseFloat(String(cotizacionParaImprimir.descuento)).toLocaleString('es-MX')}</p>
                )}
                <p>IVA: ${parseFloat(String(cotizacionParaImprimir.iva || 0)).toLocaleString('es-MX')}</p>
              </div>
              <p style={{ fontSize: '12pt', fontWeight: '900', textAlign: 'right', marginTop: '5px' }}>NETO: ${parseFloat(String(cotizacionParaImprimir.total || 0)).toLocaleString('es-MX')}</p>
              <p style={{ marginTop: '10px' }}>==========================</p>
              <div style={{ fontSize: '7.5pt', textAlign: 'center', marginTop: '5px' }}>
                <p>Vigencia 15 dias.</p>
                <p>Sujeto a cambios.</p>
                <p style={{ marginTop: '5px', fontWeight: '900' }}>actv.mx</p>
              </div>
            </div>
          )}
        </div>,
        document.body
      )}

    </section>
  );
}
